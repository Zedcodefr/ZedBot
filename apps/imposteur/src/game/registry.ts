import { randomUUID } from 'node:crypto';
import { UserError } from '@zedboard/core';
import { pick, type Random, shuffle } from './random.ts';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 20;
export const LOBBY_TIMEOUT_MS = 15 * 60_000;
export const REVEAL_TIMEOUT_MS = 2 * 60 * 60_000;
/** Nombre de paires de mots récentes à éviter, par serveur. */
export const HISTORY_SIZE = 50;

export type GameState = 'inscription' | 'preparation' | 'en-cours' | 'terminee';
export type WordPair = readonly [string, string];
/** Génère deux mots proches pour un thème, en évitant les mots récemment joués. */
export type GenerateWords = (theme: string, avoid: string[]) => Promise<WordPair>;
/** Programme un appel et renvoie la fonction qui l'annule. */
export type Schedule = (delayMs: number, callback: () => void) => () => void;

/** Copie de l'état d'une partie. Ne contient aucun secret : peut être affichée ou loggée. */
export interface GameView {
  id: string;
  guildId: string;
  channelId: string;
  messageId: string | undefined;
  hostId: string;
  themes: string[];
  players: string[];
  state: GameState;
  /** Thème tiré et ordre de passage, connus une fois les mots distribués. */
  theme: string | undefined;
  order: string[];
}

/** Solution d'une partie terminée : à ne montrer qu'à la révélation. */
export interface Solution {
  game: GameView;
  theme: string;
  impostorId: string;
  impostorWord: string;
  commonWord: string;
}

export type GameTimeout =
  | { type: 'expiree'; game: GameView }
  | { type: 'revelee'; solution: Solution };

export interface CreateGameOptions {
  guildId: string;
  channelId: string;
  hostId: string;
  /** Thèmes déjà validés par `parseThemes`. */
  themes: readonly string[];
  /**
   * Appelée quand la partie se termine d'elle-même (§F2.4, §F6.4), une fois le salon libéré.
   * Elle est lancée par une minuterie : elle doit gérer elle-même ses erreurs.
   */
  onTimeout: (timeout: GameTimeout) => void;
}

interface Deal {
  theme: string;
  order: string[];
  impostorId: string;
  impostorWord: string;
  commonWord: string;
}

interface Game extends Omit<CreateGameOptions, 'themes'> {
  id: string;
  messageId: string | undefined;
  themes: string[];
  players: Set<string>;
  state: GameState;
  deal: Deal | undefined;
  cancelTimer: () => void;
}

/** Minuterie réelle, qui n'empêche pas le processus de s'arrêter. */
const scheduleTimeout: Schedule = (delayMs, callback) => {
  const timer = setTimeout(callback, delayMs).unref();
  return () => clearTimeout(timer);
};

/**
 * Parties en mémoire (ADR-003), une seule par salon.
 * Une règle non respectée lève une `UserError`, dont le message est destiné au joueur.
 */
export class GameRegistry {
  readonly #games = new Map<string, Game>();
  readonly #history = new Map<string, WordPair[]>();
  readonly #random: Random;
  readonly #schedule: Schedule;

  constructor(options: { random?: Random; schedule?: Schedule } = {}) {
    this.#random = options.random ?? Math.random;
    this.#schedule = options.schedule ?? scheduleTimeout;
  }

  /** Ouvre les inscriptions dans un salon, l'hôte étant inscrit d'office. */
  create({ guildId, channelId, hostId, themes, onTimeout }: CreateGameOptions): GameView {
    for (const game of this.#games.values()) {
      if (game.channelId === channelId) {
        throw new UserError('Il y a déjà une partie dans ce salon.');
      }
    }
    const game: Game = {
      id: randomUUID(), // jamais réutilisé, même après un redémarrage (§F7.1)
      guildId,
      channelId,
      messageId: undefined,
      hostId,
      themes: [...themes],
      players: new Set([hostId]),
      state: 'inscription',
      deal: undefined,
      onTimeout,
      cancelTimer: () => {},
    };
    this.#games.set(game.id, game);
    this.#openLobby(game);
    return toView(game);
  }

  /** Associe la partie à son message Discord, pour la retrouver depuis une réaction. */
  attachMessage(id: string, messageId: string): GameView {
    const game = this.#get(id);
    game.messageId = messageId;
    return toView(game);
  }

  findByMessage(messageId: string): GameView | undefined {
    for (const game of this.#games.values()) {
      if (game.messageId === messageId) return toView(game);
    }
    return undefined;
  }

  join(id: string, userId: string): GameView {
    const game = this.#getLobby(id);
    if (game.players.has(userId)) throw new UserError('Tu es déjà inscrit à cette partie.');
    if (game.players.size >= MAX_PLAYERS) {
      throw new UserError(`La partie est complète (${MAX_PLAYERS} joueurs).`);
    }
    game.players.add(userId);
    return toView(game);
  }

  leave(id: string, userId: string): GameView {
    const game = this.#getLobby(id);
    if (userId === game.hostId) {
      throw new UserError("L'hôte ne peut pas quitter la partie : utilise Annuler.");
    }
    if (!game.players.delete(userId)) throw new UserError("Tu n'es pas inscrit à cette partie.");
    return toView(game);
  }

  /** Annule une partie non lancée, à la demande de l'hôte. */
  cancel(id: string, userId: string): GameView {
    const game = this.#getLobby(id);
    if (userId !== game.hostId) throw new UserError("Seul l'hôte peut annuler la partie.");
    this.#end(game);
    return toView(game);
  }

  /** Retire une partie quel que soit son état, sans contrôle. Sans effet si elle est inconnue. */
  discard(id: string): void {
    const game = this.#games.get(id);
    if (game) this.#end(game);
  }

  /**
   * Lance la partie : tire un thème, fait générer les mots, puis tire l'imposteur et l'ordre.
   * Si `generate` échoue, les inscriptions rouvrent et son erreur est relancée.
   */
  async launch(id: string, userId: string, generate: GenerateWords): Promise<GameView> {
    const game = this.#getLobby(id);
    if (userId !== game.hostId) throw new UserError("Seul l'hôte peut lancer la partie.");
    if (game.players.size < MIN_PLAYERS) {
      throw new UserError(`Il faut au moins ${MIN_PLAYERS} joueurs pour lancer la partie.`);
    }
    // Avant tout await : c'est ce qui empêche un double lancement
    game.state = 'preparation';
    game.cancelTimer();

    const theme = pick(game.themes, this.#random);
    let pair: WordPair;
    try {
      pair = await generate(theme, this.#recentWords(game.guildId));
    } catch (error) {
      this.#get(id); // partie retirée pendant la génération : ne rien rouvrir
      this.#openLobby(game);
      throw error;
    }
    this.#get(id);

    this.#remember(game.guildId, pair);
    const [impostorWord, commonWord] = this.#random() < 0.5 ? pair : [pair[1], pair[0]];
    const players = [...game.players];
    game.deal = {
      theme,
      impostorWord,
      commonWord,
      impostorId: pick(players, this.#random),
      order: shuffle(players, this.#random),
    };
    game.state = 'en-cours';
    game.cancelTimer = this.#schedule(REVEAL_TIMEOUT_MS, () => {
      const solution = this.#finish(game);
      if (solution) game.onTimeout({ type: 'revelee', solution });
    });
    return toView(game);
  }

  /** Mot secret d'un joueur : à ne montrer qu'à lui. */
  wordOf(id: string, userId: string): string {
    const game = this.#get(id);
    if (!game.players.has(userId)) throw new UserError('Tu ne joues pas dans cette partie.');
    if (!game.deal) throw new UserError('Les mots ne sont pas encore distribués.');
    return userId === game.deal.impostorId ? game.deal.impostorWord : game.deal.commonWord;
  }

  /**
   * Termine la partie et renvoie la solution, une seule fois. Renvoie `undefined` si la partie
   * est inconnue, déjà révélée ou pas encore lancée, ou si la personne ne joue pas.
   */
  reveal(id: string, userId: string): Solution | undefined {
    const game = this.#games.get(id);
    return game?.players.has(userId) ? this.#finish(game) : undefined;
  }

  #get(id: string): Game {
    const game = this.#games.get(id);
    if (!game) throw new UserError('Cette partie est terminée.');
    return game;
  }

  #getLobby(id: string): Game {
    const game = this.#get(id);
    if (game.state !== 'inscription') throw new UserError('La partie est déjà lancée.');
    return game;
  }

  /** Ouvre (ou rouvre) les inscriptions, avec un délai complet. */
  #openLobby(game: Game): void {
    game.state = 'inscription';
    game.cancelTimer = this.#schedule(LOBBY_TIMEOUT_MS, () => {
      this.#end(game);
      game.onTimeout({ type: 'expiree', game: toView(game) });
    });
  }

  #finish(game: Game): Solution | undefined {
    if (!game.deal) return undefined;
    this.#end(game);
    const { theme, impostorId, impostorWord, commonWord } = game.deal;
    return { game: toView(game), theme, impostorId, impostorWord, commonWord };
  }

  #end(game: Game): void {
    game.cancelTimer();
    game.state = 'terminee';
    this.#games.delete(game.id);
  }

  #recentWords(guildId: string): string[] {
    return (this.#history.get(guildId) ?? []).flat();
  }

  #remember(guildId: string, pair: WordPair): void {
    const history = [...(this.#history.get(guildId) ?? []), pair];
    this.#history.set(guildId, history.slice(-HISTORY_SIZE));
  }
}

function toView(game: Game): GameView {
  return {
    id: game.id,
    guildId: game.guildId,
    channelId: game.channelId,
    messageId: game.messageId,
    hostId: game.hostId,
    themes: [...game.themes],
    players: [...game.players],
    state: game.state,
    theme: game.deal?.theme,
    order: [...(game.deal?.order ?? [])],
  };
}
