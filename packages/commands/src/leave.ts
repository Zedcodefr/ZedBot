import { defineCommand, leaveVoice, UserError } from '@zedboard/core';
import { type Guild, SlashCommandBuilder } from 'discord.js';

function leave(guild: Guild | null) {
  if (!guild) {
    throw new UserError('Cette commande ne fonctionne que sur un serveur.');
  }
  if (!leaveVoice(guild)) {
    throw new UserError('Je ne suis connecté à aucun salon vocal.');
  }
  return 'Déconnecté.';
}

export default defineCommand({
  data: new SlashCommandBuilder().setName('leave').setDescription('Quitte le salon vocal'),
  async execute(interaction) {
    await interaction.reply(leave(interaction.inCachedGuild() ? interaction.guild : null));
  },
  async executeMessage(message) {
    await message.reply(leave(message.guild));
  },
});
