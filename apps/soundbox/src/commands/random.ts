import {
  type BotContext,
  defineCommand,
  getBotVoiceConnection,
  joinMemberVoice,
  UserError,
} from '@zedboard/core';
import { type Guild, type Interaction, type Message, SlashCommandBuilder } from 'discord.js';
import { getInterval } from '../config.ts';
import { formatDuration } from '../duration.ts';
import { noSoundsMessage } from '../sounds/library.ts';
import { startRandomSounds, stopRandomSounds } from '../sounds/random-player.ts';
import { soundStore } from '../sounds/store.ts';

async function start(source: Interaction | Message, guild: Guild, ctx: BotContext) {
  const count = soundStore().count(guild.id);
  if (count === 0) {
    throw new UserError(noSoundsMessage(guild.id, ctx));
  }

  const connection = await joinMemberVoice(source);
  const started = startRandomSounds(connection, guild, ctx);
  const channel = `<#${connection.joinConfig.channelId}>`;
  const mean = formatDuration(getInterval(guild.id, ctx));
  return started
    ? `🎲 C'est parti dans ${channel} : un son au hasard toutes les ${mean} en moyenne, parmi ${count} son(s).`
    : `🎲 Les sons aléatoires sont déjà lancés dans ${channel}.`;
}

function stop(guild: Guild) {
  const connection = getBotVoiceConnection(guild);
  if (!connection || !stopRandomSounds(connection)) {
    throw new UserError('Les sons aléatoires ne sont pas lancés.');
  }
  return '⏹️ Sons aléatoires arrêtés. `/leave` pour me déconnecter.';
}

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('random')
    .setDescription('Sons aléatoires dans ton salon vocal')
    .addSubcommand((s) =>
      s.setName('start').setDescription('Rejoint ton salon vocal et joue des sons au hasard'),
    )
    .addSubcommand((s) => s.setName('stop').setDescription('Arrête les sons aléatoires')),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    if (interaction.options.getSubcommand() === 'stop') {
      await interaction.reply(stop(interaction.guild));
      return;
    }
    // La connexion peut dépasser les 3 s accordées par Discord pour répondre
    await interaction.deferReply();
    await interaction.editReply(await start(interaction, interaction.guild, ctx));
  },
  // §random [start|stop]
  async executeMessage(message, [action = 'start'], ctx) {
    if (!message.inGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    switch (action.toLowerCase()) {
      case 'start':
        await message.reply(await start(message, message.guild, ctx));
        return;
      case 'stop':
        await message.reply(stop(message.guild));
        return;
      default:
        throw new UserError('Usage : `random start` ou `random stop`.');
    }
  },
});
