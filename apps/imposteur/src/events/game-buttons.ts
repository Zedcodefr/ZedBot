import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';
import type { GameController } from '../controller.ts';
import { BUTTON_PREFIX } from '../ui/messages.ts';

/** Boutons des parties : `createBot` ne traite que les slash commands. */
export const createGameButtons = (games: GameController) =>
  defineEvent({
    name: Events.InteractionCreate,
    async execute(ctx, interaction) {
      if (!interaction.isButton() || !interaction.customId.startsWith(BUTTON_PREFIX)) return;
      await games.handleButton(interaction, ctx);
    },
  });
