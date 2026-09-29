import { defineCommand, joinMemberVoice } from '@zedboard/core';
import { SlashCommandBuilder } from 'discord.js';

export default defineCommand({
  data: new SlashCommandBuilder().setName('join').setDescription('Rejoint ton salon vocal'),
  async execute(interaction) {
    // La connexion peut dépasser les 3 s accordées par Discord pour répondre
    await interaction.deferReply();
    const connection = await joinMemberVoice(interaction);
    await interaction.editReply(`Connecté à <#${connection.joinConfig.channelId}>.`);
  },
  async executeMessage(message) {
    const connection = await joinMemberVoice(message);
    await message.reply(`Connecté à <#${connection.joinConfig.channelId}>.`);
  },
});
