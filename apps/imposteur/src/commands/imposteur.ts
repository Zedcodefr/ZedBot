import { defineCommand } from '@zedboard/core';
import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import type { GameController } from '../controller.ts';

export const createImposteurCommand = (games: GameController) =>
  defineCommand({
    data: new SlashCommandBuilder()
      .setName('imposteur')
      .setDescription("Crée une partie d'Imposteur dans ce salon")
      .setContexts(InteractionContextType.Guild)
      .addStringOption((option) =>
        option
          .setName('themes')
          .setDescription('Thèmes séparés par des virgules (ex. films, métiers, plats)')
          .setRequired(true),
      ),
    execute: (interaction, ctx) => games.create(interaction, ctx),
  });
