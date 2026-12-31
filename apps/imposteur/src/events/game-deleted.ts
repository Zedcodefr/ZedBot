import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';
import type { GameController } from '../controller.ts';

/** Message d'une partie supprimé, seul ou en masse : partie abandonnée. */
export const createGameDeleted = (games: GameController) => [
  defineEvent({
    name: Events.MessageDelete,
    execute: (ctx, message) => games.handleDeleted([message.id], ctx),
  }),
  defineEvent({
    name: Events.MessageBulkDelete,
    execute: (ctx, messages) => games.handleDeleted(messages.keys(), ctx),
  }),
];
