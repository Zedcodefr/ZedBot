import { defineCommand } from '@zedboard/core';
import { SlashCommandBuilder } from 'discord.js';

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Répond pong et affiche la latence'),
  async execute(interaction, { client }) {
    await interaction.reply(`Pong ! Latence : ${client.ws.ping} ms`);
  },
  async executeMessage(message, _args, { client }) {
    await message.reply(`Pong ! Latence : ${client.ws.ping} ms`);
  },
});
