import { join } from 'node:path';
import {
  type Channel,
  Client,
  type ClientOptions,
  Events,
  GatewayIntentBits,
  type Guild,
  type Interaction,
  type Message,
  MessageFlags,
} from 'discord.js';
import type { Command } from './command.ts';
import { UserError } from './errors.ts';
import type { AnyEvent } from './event.ts';
import { createGuildConfigStore, type GuildConfigStore } from './guild-config.ts';
import { createLogger, type Logger } from './logger.ts';
import { leaveAllVoice } from './voice.ts';

export interface BotOptions {
  /** Nom du bot, utilisé dans les logs. */
  name: string;
  token: string;
  intents: ClientOptions['intents'];
  /** Options supplémentaires passées au `Client` discord.js. */
  clientOptions?: Omit<ClientOptions, 'intents'>;
  commands?: Command[];
  events?: AnyEvent[];
  logLevel?: Parameters<typeof createLogger>[1];
  /** Dossier des données persistantes du bot (config des serveurs…). Par défaut : "data". */
  dataDir?: string;
}

export interface BotContext {
  name: string;
  client: Client;
  logger: Logger;
  commands: ReadonlyMap<string, Command>;
  /** Configuration persistante de chaque serveur. */
  config: GuildConfigStore;
}

export interface Bot extends BotContext {
  /** Connecte le bot et gère l'arrêt propre sur SIGINT/SIGTERM. */
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createBot(options: BotOptions): Bot {
  const logger = createLogger(options.name, options.logLevel);
  const client = new Client({ ...options.clientOptions, intents: options.intents });
  const commands = new Map((options.commands ?? []).map((c) => [c.data.name, c]));
  const config = createGuildConfigStore(join(options.dataDir ?? 'data', 'bot.sqlite'));
  const ctx: BotContext = { name: options.name, client, logger, commands, config };

  // Index des commandes par préfixe : nom + alias
  const prefixCommands = new Map<string, Command>();
  for (const command of commands.values()) {
    if (!command.executeMessage) continue;
    for (const name of [command.data.name, ...(command.aliases ?? [])]) {
      prefixCommands.set(name.toLowerCase(), command);
    }
  }

  client.once(Events.ClientReady, (c) => {
    logger.info(`Connecté en tant que ${c.user.tag} (${commands.size} commande(s))`);
  });

  client.on(Events.InteractionCreate, (interaction) => handleInteraction(interaction, ctx));

  if (prefixCommands.size > 0) {
    const intents = client.options.intents;
    const missing = (['GuildMessages', 'MessageContent'] as const).filter(
      (name) => !intents.has(GatewayIntentBits[name]),
    );
    if (missing.length > 0) {
      logger.warn(
        `Commandes par préfixe inactives : intent(s) manquant(s) ${missing.join(', ')} dans createBot({ intents }).`,
      );
    }
    client.on(Events.MessageCreate, (message) => handleMessage(message, prefixCommands, ctx));
  }

  for (const event of options.events ?? []) {
    const listener = async (...args: unknown[]) => {
      try {
        // biome-ignore lint/suspicious/noExplicitAny: le typage est garanti par defineEvent
        await (event.execute as any)(ctx, ...args);
      } catch (error) {
        logger.error(`Erreur dans l'événement "${event.name}"`, error);
      }
    };
    if (event.once) client.once(event.name, listener);
    else client.on(event.name, listener);
  }

  const stop = async () => {
    logger.info('Arrêt…');
    leaveAllVoice(client);
    await client.destroy();
    config.close();
  };

  const start = async () => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => void stop().then(() => process.exit(0)));
    }
    await client.login(options.token);
  };

  return { ...ctx, start, stop };
}

async function handleInteraction(interaction: Interaction, ctx: BotContext) {
  if (!interaction.isChatInputCommand()) return;

  const command = ctx.commands.get(interaction.commandName);
  if (!command) {
    ctx.logger.warn(`Commande inconnue : /${interaction.commandName}`);
    return;
  }

  const botChannelId = command.anyChannel
    ? undefined
    : getRequiredChannel(
        interaction.inCachedGuild() ? interaction.guild : null,
        interaction.channel,
        ctx,
      );
  if (botChannelId) {
    await interaction
      .reply({
        content: `Les commandes se font dans <#${botChannelId}>.`,
        flags: MessageFlags.Ephemeral,
      })
      .catch(() => {});
    return;
  }

  try {
    await command.execute(interaction, ctx);
  } catch (error) {
    const isUserError = error instanceof UserError;
    if (!isUserError) ctx.logger.error(`Erreur dans /${interaction.commandName}`, error);

    const content = isUserError ? error.message : 'Une erreur est survenue.';
    const reply = { content, flags: MessageFlags.Ephemeral } as const;
    const send = interaction.replied
      ? interaction.followUp(reply)
      : interaction.deferred
        ? interaction.editReply({ content })
        : interaction.reply(reply);
    await send.catch(() => {});
  }
}

async function handleMessage(
  message: Message,
  prefixCommands: ReadonlyMap<string, Command>,
  ctx: BotContext,
) {
  if (message.author.bot) return;

  const prefix = ctx.config.getPrefix(message.guildId);
  if (!message.content.startsWith(prefix)) return;

  const [name = '', ...args] = message.content.slice(prefix.length).trim().split(/\s+/);
  const command = prefixCommands.get(name.toLowerCase());
  if (!command?.executeMessage) return;

  const botChannelId = command.anyChannel
    ? undefined
    : getRequiredChannel(message.guild, message.channel, ctx);
  if (botChannelId) {
    await message.reply(`Les commandes se font dans <#${botChannelId}>.`).catch(() => {});
    return;
  }

  try {
    await command.executeMessage(message, args, ctx);
  } catch (error) {
    const isUserError = error instanceof UserError;
    if (!isUserError) ctx.logger.error(`Erreur dans ${prefix}${name}`, error);
    await message.reply(isUserError ? error.message : 'Une erreur est survenue.').catch(() => {});
  }
}

/**
 * Renvoie l'ID du salon du bot si la commande est lancée ailleurs, sinon undefined.
 * Les fils du salon du bot sont acceptés. Si le salon configuré a été supprimé,
 * la restriction est ignorée pour ne pas bloquer toutes les commandes.
 */
function getRequiredChannel(guild: Guild | null, channel: Channel | null, ctx: BotContext) {
  if (!guild) return undefined;

  const { botChannelId } = ctx.config.get(guild.id);
  if (!botChannelId || !guild.channels.cache.has(botChannelId)) return undefined;

  const inBotChannel =
    channel?.id === botChannelId ||
    (channel?.isThread() === true && channel.parentId === botChannelId);
  return inBotChannel ? undefined : botChannelId;
}
