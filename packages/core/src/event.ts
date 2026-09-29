import type { ClientEvents } from 'discord.js';
import type { BotContext } from './bot.ts';

export interface Event<K extends keyof ClientEvents = keyof ClientEvents> {
  name: K;
  once?: boolean;
  execute(ctx: BotContext, ...args: ClientEvents[K]): unknown;
}

/** Union de tous les événements possibles, pour pouvoir les stocker dans un même tableau. */
export type AnyEvent = { [K in keyof ClientEvents]: Event<K> }[keyof ClientEvents];

export const defineEvent = <K extends keyof ClientEvents>(event: Event<K>): Event<K> => event;
