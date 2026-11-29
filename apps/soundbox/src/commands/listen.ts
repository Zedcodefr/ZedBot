import {
  type BotContext,
  defineCommand,
  getBotVoiceConnection,
  joinMemberVoice,
  UserError,
} from '@zedboard/core';
import {
  type Guild,
  type Interaction,
  type Message,
  SlashCommandBuilder,
  type TextBasedChannel,
} from 'discord.js';
import { env } from '../env.ts';
import { startTriggerListening, stopTriggerListening } from '../listen/listener.ts';
import { soundStore } from '../sounds/store.ts';

async function start(
  source: Interaction | Message,
  guild: Guild,
  channel: TextBasedChannel | null,
  transcript: boolean,
  ctx: BotContext,
) {
  if (!env.VOSK_URL) {
    throw new UserError("La reconnaissance vocale n'est pas configurée sur ce bot (VOSK_URL).");
  }
  const count = soundStore().countTriggers(guild.id);
  if (count === 0 && !transcript) {
    throw new UserError(
      'Aucun déclencheur : ajoutes-en avec `/trigger add` (ex. `/trigger add phrase:bonjour son:3`).',
    );
  }
  if (transcript && !channel?.isSendable()) {
    throw new UserError('Je ne peux pas écrire la transcription dans ce salon.');
  }

  const connection = await joinMemberVoice(source);
  const started = startTriggerListening(connection, guild, ctx, {
    voskUrl: env.VOSK_URL,
    transcriptChannel: transcript && channel?.isSendable() ? channel : undefined,
  });
  const voice = `<#${connection.joinConfig.channelId}>`;
  if (!started) return `🎙️ J'écoute déjà ${voice}. \`/listen stop\` pour arrêter.`;

  return [
    `🎙️ J'écoute ${voice} : ${count} déclencheur(s)${transcript ? ', transcription écrite ici' : ''}.`,
    'La reconnaissance vocale est faite sur le serveur du bot, rien n’est enregistré.',
  ].join('\n');
}

function stop(guild: Guild) {
  const connection = getBotVoiceConnection(guild);
  if (!connection || !stopTriggerListening(connection)) {
    throw new UserError("L'écoute n'est pas lancée.");
  }
  return '⏹️ Écoute arrêtée. `/leave` pour me déconnecter.';
}

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('listen')
    .setDescription('Écoute ton salon vocal et joue un son quand un déclencheur est prononcé')
    .addSubcommand((s) =>
      s
        .setName('start')
        .setDescription('Rejoint ton salon vocal et écoute (voir /trigger)')
        .addBooleanOption((o) =>
          o.setName('transcription').setDescription('Écrit ce qui est dit dans ce salon'),
        ),
    )
    .addSubcommand((s) => s.setName('stop').setDescription("Arrête l'écoute")),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    if (interaction.options.getSubcommand() === 'stop') {
      await interaction.reply(stop(interaction.guild));
      return;
    }
    const transcript = interaction.options.getBoolean('transcription') ?? false;
    // La connexion peut dépasser les 3 s accordées par Discord pour répondre
    await interaction.deferReply();
    await interaction.editReply(
      await start(interaction, interaction.guild, interaction.channel, transcript, ctx),
    );
  },
  // §listen [start|stop] [transcription]
  async executeMessage(message, [action = 'start', option = ''], ctx) {
    if (!message.inGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    switch (action.toLowerCase()) {
      case 'start': {
        const transcript = option.toLowerCase() === 'transcription';
        await message.reply(await start(message, message.guild, message.channel, transcript, ctx));
        return;
      }
      case 'stop':
        await message.reply(stop(message.guild));
        return;
      default:
        throw new UserError('Usage : `listen start [transcription]` ou `listen stop`.');
    }
  },
});
