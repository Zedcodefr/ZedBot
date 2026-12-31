import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';
import type { GameController } from '../controller.ts';

/** Réaction 👁️ d'un joueur sur le message de sa partie : révélation. */
export const createGameReveal = (games: GameController) =>
  defineEvent({
    name: Events.MessageReactionAdd,
    execute: (ctx, reaction, user) => games.handleReaction(reaction, user, ctx),
  });
