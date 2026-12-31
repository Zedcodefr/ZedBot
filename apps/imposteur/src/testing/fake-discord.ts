import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { inspect } from 'node:util';
import { createBot, UserError } from '@zedboard/core';
import { Collection, DiscordAPIError, Events } from 'discord.js';
import { createImposteurCommand } from '../commands/imposteur.ts';
import { GameController } from '../controller.ts';
import { createGameEvents } from '../events/index.ts';
import { GameRegistry, type GenerateWords, type WordPair } from '../game/index.ts';

export const PAIR: WordPair = ['plage', 'piscine'];
export const CHANNEL = 'salon';
const GUILD = 'serveur';

/** Message tel que Discord le recevrait (constructeurs convertis en JSON). */
export interface Payload {
  content: string;
  components?: { components: { custom_id: string; label: string }[] }[];
  allowedMentions?: unknown;
  flags?: number;
}
export interface Sent {
  kind: 'send' | 'edit' | 'react' | 'dm';
  /** Message concerné, ou destinataire du message privé. */
  target: string;
  payload: Payload;
}
type Hook = (sent: Sent) => unknown;

const toPayload = (options: unknown): Payload => JSON.parse(JSON.stringify(options));

/** Erreur de l'API, avec le corps de la requête comme dans la vraie vie. */
export const apiError = (code: number, body: unknown = {}) =>
  new DiscordAPIError({ code, message: `erreur ${code}` }, code, 403, 'POST', 'http://discord', {
    body,
    files: undefined,
  });

/**
 * Bot complet (vrai `createBot`, commande et événements) sans connexion à Discord. Tout ce qui
 * part vers Discord est enregistré dans `sent`. `hook` s'exécute avant chaque envoi : il peut
 * lever une erreur ou faire attendre.
 */
export function fakeDiscord(
  t: TestContext,
  { random = () => 0, generate = async () => PAIR }: Partial<FakeOptions> = {},
) {
  const sent: Sent[] = [];
  const logs: string[] = [];
  for (const level of ['debug', 'info', 'warn', 'error'] as const) {
    t.mock.method(console, level, (...args: unknown[]) => {
      logs.push(args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' '));
    });
  }

  const timers = new Set<{ delayMs: number; callback: () => void }>();
  const registry = new GameRegistry({
    random,
    schedule(delayMs, callback) {
      const timer = { delayMs, callback };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
  });
  const games = new GameController({ registry, createGenerator: () => generate });

  const dataDir = mkdtempSync(join(tmpdir(), 'imposteur-'));
  const bot = createBot({
    name: 'test',
    token: 'faux',
    intents: [],
    commands: [createImposteurCommand(games)],
    events: createGameEvents(games),
    logLevel: 'debug',
    dataDir,
  });
  t.after(async () => {
    await bot.stop();
    rmSync(dataDir, { recursive: true });
  });

  const state = { hook: (() => {}) as Hook, canWrite: true, messageCount: 0 };
  const record = async (kind: Sent['kind'], target: string, options: unknown) => {
    const entry = { kind, target, payload: toPayload(options) };
    await state.hook(entry);
    sent.push(entry);
  };

  const guild = { id: GUILD, members: { me: {} }, channels: { cache: new Map() } };
  const channels = new Map<string, object>();
  const channel = (id: string) => {
    const existing = channels.get(id);
    if (existing) return existing;
    const created = {
      id,
      guild,
      isDMBased: () => false,
      isThread: () => false,
      isSendable: () => true,
      isTextBased: () => true,
      permissionsFor: () => ({ has: () => state.canWrite }),
      toString: () => `<#${id}>`,
      async send(options: unknown) {
        const messageId = `message-${++state.messageCount}`;
        await record('send', messageId, options);
        return { id: messageId };
      },
      messages: {
        edit: (messageId: string, options: unknown) => record('edit', messageId, options),
        react: (messageId: string, emoji: string) => record('react', messageId, { content: emoji }),
      },
    };
    channels.set(id, created);
    guild.channels.cache.set(id, created);
    return created;
  };

  const { client } = bot;
  // biome-ignore lint/suspicious/noExplicitAny: remplacements partiels de discord.js
  const fakeClient = client as any;
  fakeClient.channels.fetch = async (id: string) => channel(id);
  fakeClient.users.send = (id: string, options: unknown) => record('dm', id, options);

  /** Interaction factice. `replies` contient ce que voit la personne, elle seule. */
  const interaction = (userId: string, channelId: string, extra: object) => {
    const replies: Payload[] = [];
    const fake = {
      user: { id: userId },
      guildId: GUILD,
      guild,
      channel: channel(channelId),
      deferred: false,
      replied: false,
      inCachedGuild: () => true,
      isChatInputCommand: () => false,
      isButton: () => false,
      async reply(options: unknown) {
        if (fake.deferred || fake.replied) throw new Error('Interaction déjà acquittée');
        fake.replied = true;
        replies.push(toPayload(options));
      },
      async followUp(options: unknown) {
        if (!fake.deferred && !fake.replied) throw new Error('Interaction non acquittée');
        replies.push(toPayload(options));
      },
      async editReply(options: unknown) {
        replies.push(toPayload(options));
      },
      async deferReply() {
        fake.deferred = true;
      },
      async deferUpdate() {
        fake.deferred = true;
      },
      async deleteReply() {},
      ...extra,
    };
    return { fake, replies };
  };

  // biome-ignore lint/suspicious/noExplicitAny: objets factices
  const emit = (event: string, ...args: any[]) => client.emit(event as any, ...(args as [any]));

  const discord = {
    sent,
    logs,
    bot,
    registry,
    timers,
    state,
    /** Dernier contenu affiché par le message public. */
    get display(): Payload {
      return (sent.findLast(({ kind }) => kind === 'send' || kind === 'edit') as Sent).payload;
    },
    async command(userId: string, themes = 'plats', channelId = CHANNEL, extra: object = {}) {
      const { fake, replies } = interaction(userId, channelId, {
        isChatInputCommand: () => true,
        commandName: 'imposteur',
        options: { getString: () => themes },
        ...extra,
      });
      emit(Events.InteractionCreate, fake);
      await settle();
      return replies;
    },
    /** Clic sur un bouton d'un message (par défaut : le message public affiché). */
    click(userId: string, customId: string, messageId = 'message-1', extra: object = {}) {
      const { fake, replies } = interaction(userId, CHANNEL, {
        isButton: () => true,
        customId,
        message: { id: messageId },
        ...extra,
      });
      emit(Events.InteractionCreate, fake);
      return replies;
    },
    /** `customId` du bouton affiché portant ce libellé. */
    button(label: string): string {
      const all = discord.display.components?.flatMap((row) => row.components) ?? [];
      const found = all.find((button) => button.label === label);
      if (!found) throw new Error(`Bouton « ${label} » absent`);
      return found.custom_id;
    },
    react(userId: string, { emoji = '👁️', bot = false, messageId = 'message-1' } = {}) {
      emit(
        Events.MessageReactionAdd,
        { emoji: { name: emoji }, message: { id: messageId, partial: true } },
        { id: userId, bot },
        {},
      );
    },
    remove(...messageIds: string[]) {
      if (messageIds.length === 1) emit(Events.MessageDelete, { id: messageIds[0] });
      else {
        const messages = new Collection(messageIds.map((id) => [id, { id }]));
        emit(Events.MessageBulkDelete, messages, channel(CHANNEL));
      }
    },
    /** Inscriptions ouvertes par « hote », avec j1 et j2. */
    async open() {
      await discord.command('hote');
      discord.click('j1', discord.button('Rejoindre'));
      discord.click('j2', discord.button('Rejoindre'));
      await settle();
    },
    async start() {
      await discord.open();
      const replies = discord.click('hote', discord.button('Lancer'));
      await settle();
      return replies;
    },
    /** Fait expirer la minuterie en cours. */
    async expire() {
      const [timer] = timers;
      if (!timer) throw new Error('Aucune minuterie');
      timers.delete(timer);
      timer.callback();
      await settle();
    },
  };
  return discord;
}

interface FakeOptions {
  random: () => number;
  generate: GenerateWords;
}

/** Laisse se terminer tout le travail asynchrone en cours. */
export async function settle() {
  for (let i = 0; i < 5; i++) await setImmediate();
}

/** Promesse résolue à la demande. */
export function deferred<T = void>() {
  return Promise.withResolvers<T>();
}

export const generationFailure = () => new UserError('Claude ne répond pas.');
