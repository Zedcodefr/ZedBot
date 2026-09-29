import { defineCommand, getBotVoiceConnection, stopSound, UserError } from '@zedboard/core';
import { type Guild, SlashCommandBuilder } from 'discord.js';

function stop(guild: Guild | null) {
  if (!guild) {
    throw new UserError('Cette commande ne fonctionne que sur un serveur.');
  }
  const connection = getBotVoiceConnection(guild);
  if (!connection || !stopSound(connection)) {
    throw new UserError('Aucun son en cours.');
  }
  return '⏹️ Son arrêté.';
}

export default defineCommand({
  data: new SlashCommandBuilder().setName('stop').setDescription('Arrête le son en cours'),
  async execute(interaction) {
    await interaction.reply(stop(interaction.inCachedGuild() ? interaction.guild : null));
  },
  async executeMessage(message) {
    await message.reply(stop(message.guild));
  },
});
