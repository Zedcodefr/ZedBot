import { type BotContext, sendMessage, sendMessageToChannel, UserError } from '@zedboard/core';
import {
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  DiscordAPIError,
  HTTPError,
  MessageFlags,
  type MessageReaction,
  type PartialMessageReaction,
  type PartialUser,
  RESTJSONErrorCodes,
  type User,
} from 'discord.js';
import {
  GameRegistry,
  type GameTimeout,
  type GameView,
  type GenerateWords,
  parseThemes,
  type Solution,
} from './game/index.ts';
import {
  cancelledMessage,
  expiredMessage,
  type GameMessage,
  gameMessage,
  lobbyMessage,
  preparationMessage,
  REVEAL_EMOJI,
  secretMessage,
  solutionMessage,
} from './ui/messages.ts';
import { createWordGenerator } from './words/index.ts';

const ABANDONED =
  'La partie est abandonnée : son message est introuvable ou ne peut plus être modifié.';

export interface GameControllerOptions {
  registry?: GameRegistry;
  /** Appelée au premier lancement. Par défaut : génération avec Claude. */
  createGenerator?: (ctx: BotContext) => GenerateWords;
}

/**
 * Relie le moteur de jeu à Discord : un message public par partie, édité à chaque étape.
 *
 * Secret des mots (§F4.6) : une erreur de l'API Discord contient le corps de la requête, donc
 * parfois un mot. Aucune ne doit sortir d'ici ni être loggée telle quelle : voir `describeError`.
 */
export class GameController {
  readonly #registry: GameRegistry;
  readonly #createGenerator: (ctx: BotContext) => GenerateWords;
  #generate: GenerateWords | undefined;
  /** File des éditions de chaque partie. */
  readonly #edits = new Map<string, { latest: number; tail: Promise<void> }>();
  /** Messages supprimés pendant l'envoi d'un message de partie, dont l'ID est encore inconnu. */
  readonly #deletedWhileSending = new Set<string>();
  #sending = 0;

  constructor(options: GameControllerOptions = {}) {
    this.#registry = options.registry ?? new GameRegistry();
    this.#createGenerator =
      options.createGenerator ?? (({ logger }) => createWordGenerator({ logger }));
  }

  /** `/imposteur` : crée la partie et poste son message. */
  async create(interaction: ChatInputCommandInteraction, ctx: BotContext): Promise<void> {
    if (!interaction.inCachedGuild()) {
      throw new UserError("Cette commande n'est disponible que sur un serveur.");
    }
    const themes = parseThemes(interaction.options.getString('themes', true));
    const channel = interaction.channel;
    if (!channel?.isSendable()) throw new UserError("Je n'ai pas accès à ce salon.");
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const game = this.#registry.create({
      guildId: interaction.guildId,
      channelId: channel.id,
      hostId: interaction.user.id,
      themes,
      onTimeout: (timeout) => void this.#onTimeout(timeout, ctx),
    });

    this.#sending++;
    try {
      const [message] = await sendMessage(channel, lobbyMessage(game));
      if (!message || this.#deletedWhileSending.has(message.id)) throw new UserError(ABANDONED);
      this.#registry.attachMessage(game.id, message.id);
    } catch (error) {
      this.#registry.discard(game.id);
      if (error instanceof UserError) throw error;
      ctx.logger.error("Impossible de poster le message d'une partie :", describeError(error));
      throw new UserError("Je n'arrive pas à écrire dans ce salon : la partie n'est pas créée.");
    } finally {
      if (--this.#sending === 0) this.#deletedWhileSending.clear();
    }
    ctx.logger.info(`Partie ${game.id} créée dans le salon ${game.channelId}`);
    // Le message public suffit : la réponse éphémère n'apporte rien de plus
    await interaction.deleteReply().catch(() => {});
  }

  /** Clic sur un bouton de partie. Répond toujours elle-même en cas d'erreur. */
  async handleButton(interaction: ButtonInteraction, ctx: BotContext): Promise<void> {
    const [, action, id = ''] = interaction.customId.split(':');
    try {
      if (action === 'mot') {
        const word = this.#registry.wordOf(id, interaction.user.id);
        await interaction.reply({ ...secretMessage(word), flags: MessageFlags.Ephemeral });
        return;
      }

      // Acquitter avant de modifier la partie : si Discord refuse, rien n'a changé
      await interaction.deferUpdate();
      // Le clic peut arriver avant la fin de l'envoi du message, donc avant son attachement
      this.#registry.attachMessage(id, interaction.message.id);
      const userId = interaction.user.id;
      switch (action) {
        case 'rejoindre':
          return await this.#showLobby(this.#registry.join(id, userId), ctx);
        case 'quitter':
          return await this.#showLobby(this.#registry.leave(id, userId), ctx);
        case 'annuler':
          return await this.#refresh(this.#registry.cancel(id, userId), cancelledMessage(), ctx);
        case 'lancer':
          return await this.#launch(id, interaction.message.id, userId, ctx);
      }
    } catch (error) {
      const isUserError = error instanceof UserError;
      if (!isUserError) ctx.logger.error(`Erreur du bouton "${action}" :`, describeError(error));
      const reply = {
        content: isUserError ? error.message : 'Une erreur est survenue.',
        flags: MessageFlags.Ephemeral,
      } as const;
      await (interaction.deferred || interaction.replied
        ? interaction.followUp(reply)
        : interaction.reply(reply)
      ).catch(() => {});
    }
  }

  /** Réaction 👁️ d'un joueur : révèle la solution, une seule fois (§F6). */
  async handleReaction(
    reaction: MessageReaction | PartialMessageReaction,
    user: User | PartialUser,
    ctx: BotContext,
  ): Promise<void> {
    if (user.bot || !isRevealEmoji(reaction.emoji.name)) return;
    const game = this.#registry.findByMessage(reaction.message.id);
    const solution = game && this.#registry.reveal(game.id, user.id);
    if (solution) await this.#showSolution(solution, ctx);
  }

  /** Messages supprimés : abandonne les parties concernées, sans rien révéler (§F6.5). */
  handleDeleted(messageIds: Iterable<string>, ctx: BotContext): void {
    for (const messageId of messageIds) {
      const game = this.#registry.findByMessage(messageId);
      if (game) this.#abandon(game, ctx);
      else if (this.#sending > 0) this.#deletedWhileSending.add(messageId);
    }
  }

  async #launch(id: string, messageId: string, userId: string, ctx: BotContext): Promise<void> {
    let started = false;
    let game: GameView;
    try {
      game = await this.#registry.launch(id, userId, (theme, avoid) => {
        started = true;
        const preparing = this.#registry.findByMessage(messageId);
        if (preparing) void this.#refresh(preparing, preparationMessage(preparing), ctx);
        this.#generate ??= this.#createGenerator(ctx);
        return this.#generate(theme, avoid);
      });
    } catch (error) {
      if (!started) throw error; // lancement refusé : la partie n'a pas changé
      await this.#reopenLobby(messageId, error, ctx);
      return;
    }

    try {
      await this.#edit(game, gameMessage(game), ctx);
    } catch (error) {
      ctx.logger.error(`Partie ${id} : affichage du jeu impossible :`, describeError(error));
      if (!this.#registry.findByMessage(messageId)) return; // révélée ou supprimée entre-temps
      // Aucun mot n'est encore parti : mieux vaut abandonner que jouer sans bouton ni consigne
      this.#abandon(game, ctx);
      throw new UserError(ABANDONED);
    }
    if (!this.#registry.findByMessage(messageId)) return;
    ctx.logger.info(`Partie ${id} lancée (${game.players.length} joueurs)`);

    const [refused, reacted] = await Promise.all([
      this.#sendWords(game, ctx),
      this.#addReaction(game, ctx),
    ]);
    // Une révélation a pu avoir lieu pendant les envois : ne pas l'écraser
    if ((refused.length > 0 || !reacted) && this.#registry.findByMessage(messageId)) {
      await this.#refresh(game, gameMessage(game, { refused, reactionMissing: !reacted }), ctx);
    }
  }

  /** Après un échec de génération, réaffiche les inscriptions si la partie existe encore. */
  async #reopenLobby(messageId: string, cause: unknown, ctx: BotContext): Promise<void> {
    const game = this.#registry.findByMessage(messageId);
    if (!game) throw new UserError(ABANDONED);
    if (!(cause instanceof UserError)) {
      ctx.logger.error(`Partie ${game.id} : échec de la génération :`, describeError(cause));
    }
    const notice =
      cause instanceof UserError ? cause.message : 'La génération des mots a échoué. Réessaie.';
    try {
      await this.#edit(game, lobbyMessage(game, notice), ctx);
    } catch (error) {
      ctx.logger.error(`Partie ${game.id} : retour aux inscriptions :`, describeError(error));
      // Sans boutons, personne ne pourrait relancer ni annuler : libérer le salon
      if (this.#registry.findByMessage(messageId)?.state === 'inscription') {
        this.#abandon(game, ctx);
      }
      throw new UserError(ABANDONED);
    }
  }

  /** Envoie les mots en message privé et renvoie les joueurs qui ne l'ont pas reçu. */
  async #sendWords(game: GameView, ctx: BotContext): Promise<string[]> {
    const refused = await Promise.all(
      game.players.map(async (playerId) => {
        try {
          const word = this.#registry.wordOf(game.id, playerId);
          await ctx.client.users.send(playerId, secretMessage(word));
          return [];
        } catch (error) {
          ctx.logger.warn(`Message privé refusé par ${playerId} :`, describeError(error));
          return [playerId];
        }
      }),
    );
    return refused.flat();
  }

  async #addReaction(game: GameView, ctx: BotContext): Promise<boolean> {
    try {
      const { messages, messageId } = await getMessages(game, ctx);
      await messages.react(messageId, REVEAL_EMOJI);
      return true;
    } catch (error) {
      ctx.logger.warn(`Partie ${game.id} : réaction impossible :`, describeError(error));
      return false;
    }
  }

  async #showSolution(solution: Solution, ctx: BotContext): Promise<void> {
    const { game } = solution;
    const message = solutionMessage(solution);
    ctx.logger.info(`Partie ${game.id} révélée`);
    try {
      await this.#edit(game, message, ctx);
    } catch (error) {
      ctx.logger.warn(`Partie ${game.id} : édition de la solution :`, describeError(error));
      if (isUnknownMessage(error)) return; // message supprimé : ne rien publier (§F6.5)
      // La partie est finie : sans ce nouveau message, la solution serait perdue
      await sendMessageToChannel(ctx.client, game.channelId, message).catch((failure: unknown) =>
        ctx.logger.error(`Partie ${game.id} : solution non publiée :`, describeError(failure)),
      );
    }
  }

  /** Fin de partie par minuterie : aucune erreur ne doit en sortir. */
  async #onTimeout(timeout: GameTimeout, ctx: BotContext): Promise<void> {
    try {
      if (timeout.type === 'revelee') await this.#showSolution(timeout.solution, ctx);
      else await this.#refresh(timeout.game, expiredMessage(), ctx);
    } catch (error) {
      ctx.logger.error('Erreur à la fin automatique d’une partie :', describeError(error));
    }
  }

  #showLobby(game: GameView, ctx: BotContext): Promise<void> {
    return this.#refresh(game, lobbyMessage(game), ctx);
  }

  #abandon(game: GameView, ctx: BotContext): void {
    if (!game.messageId || !this.#registry.findByMessage(game.messageId)) return; // déjà finie
    this.#registry.discard(game.id);
    ctx.logger.info(`Partie ${game.id} abandonnée`);
  }

  /** Édition non indispensable : un échec est loggé, et abandonne la partie si le message n'existe plus. */
  async #refresh(game: GameView, message: GameMessage, ctx: BotContext): Promise<void> {
    try {
      await this.#edit(game, message, ctx);
    } catch (error) {
      ctx.logger.warn(`Partie ${game.id} : édition du message :`, describeError(error));
      if (isUnknownMessage(error)) this.#abandon(game, ctx);
    }
  }

  /**
   * Édite le message de la partie, dans l'ordre des appels. Une édition remplacée par une plus
   * récente avant d'avoir commencé est abandonnée : sa promesse est tenue sans rien envoyer.
   */
  #edit(game: GameView, message: GameMessage, ctx: BotContext): Promise<void> {
    const queue = this.#edits.get(game.id) ?? { latest: 0, tail: Promise.resolve() };
    this.#edits.set(game.id, queue);
    const turn = ++queue.latest;
    const result = queue.tail.then(async () => {
      if (turn !== queue.latest) return;
      const { messages, messageId } = await getMessages(game, ctx);
      await messages.edit(messageId, message);
    });
    queue.tail = result
      .catch(() => {}) // l'appelant reçoit l'erreur par `result`
      .then(() => {
        if (turn === queue.latest) this.#edits.delete(game.id);
      });
    return result;
  }
}

/** Le message n'est désigné que par ses ID : il peut être hors cache (minuteries, partials). */
async function getMessages({ channelId, messageId }: GameView, { client }: BotContext) {
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased() || !messageId) throw new Error('Message de partie inaccessible');
  return { messages: channel.messages, messageId };
}

/** Discord peut omettre le sélecteur de variante (U+FE0F) de l'emoji. */
function isRevealEmoji(name: string | null): boolean {
  return name?.replaceAll('\uFE0F', '') === REVEAL_EMOJI.replaceAll('\uFE0F', '');
}

function isUnknownMessage(error: unknown): boolean {
  return error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
}

/** Version loggable d'une erreur : celles de l'API contiennent la requête, donc parfois un mot. */
function describeError(error: unknown): unknown {
  if (error instanceof DiscordAPIError) return `API Discord ${error.code} (HTTP ${error.status})`;
  if (error instanceof HTTPError) return `API Discord (HTTP ${error.status})`;
  return error;
}

/** Parties du bot. Sans effet tant qu'aucune partie n'est créée : `deploy` peut l'importer. */
export const games = new GameController();
