import { type BotContext, defineCommand, sendMessage, UserError } from '@zedboard/core';
import { type Guild, SlashCommandBuilder, type TextBasedChannel } from 'discord.js';
import { DELETE_EMOJI } from '../events/sound-reaction.ts';
import { noSoundsMessage } from '../sounds/library.ts';
import { type Sound, soundStore } from '../sounds/store.ts';

const PAGE_SIZE = 10;

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} Ko` : `${(bytes / 1024 / 1024).toFixed(1)} Mo`;

const soundLine = (sound: Sound) =>
  `**#${sound.id} · ${sound.name}** (${formatSize(sound.size)}) — par <@${sound.authorId}>, <t:${Math.floor(sound.createdAt / 1000)}:d> · https://discord.com/channels/${sound.guildId}/${sound.channelId}/${sound.messageId}`;

/** Texte d'en-tête de la page demandée. Lève une UserError si la page n'existe pas. */
function header(guild: Guild, page: number, ctx: BotContext) {
  const store = soundStore();
  const total = store.count(guild.id);
  if (total === 0) {
    throw new UserError(noSoundsMessage(guild.id, ctx));
  }

  const pageCount = Math.ceil(total / PAGE_SIZE);
  if (page < 1 || page > pageCount) {
    throw new UserError(`Page inexistante : il y a ${pageCount} page(s).`);
  }

  const prefix = ctx.config.getPrefix(guild.id);
  const lines = [
    `🔊 **${total} son(s)** — page ${page}/${pageCount}`,
    `Réagis avec ${DELETE_EMOJI} sous un son pour le supprimer (son auteur ou un modérateur).`,
  ];
  if (page < pageCount) {
    lines.push(`Suite : \`/sounds page:${page + 1}\` ou \`${prefix}sounds ${page + 1}\`.`);
  }
  return {
    text: lines.join('\n'),
    sounds: store.list(guild.id, (page - 1) * PAGE_SIZE, PAGE_SIZE),
  };
}

/** Un message par son, avec la réaction de suppression. */
async function postSounds(channel: TextBasedChannel | null, sounds: Sound[], ctx: BotContext) {
  if (!channel?.isSendable()) throw new UserError('Je ne peux pas écrire dans ce salon.');
  const store = soundStore();
  for (const sound of sounds) {
    // allowedMentions vide : l'auteur de chaque son n'est pas notifié
    const [message] = await sendMessage(channel, {
      content: soundLine(sound),
      allowedMentions: { parse: [] },
    });
    if (!message) continue;
    store.linkMessage(message.id, sound.id);
    await message
      .react(DELETE_EMOJI)
      .catch((error) => ctx.logger.warn('Réaction de suppression impossible', error));
  }
}

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('sounds')
    .setDescription('Liste les sons (réagis ❌ pour en supprimer un)')
    .addIntegerOption((o) => o.setName('page').setDescription('Numéro de page').setMinValue(1)),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    const { text, sounds } = header(
      interaction.guild,
      interaction.options.getInteger('page') ?? 1,
      ctx,
    );
    await interaction.reply({ content: text, allowedMentions: { parse: [] } });
    await postSounds(interaction.channel, sounds, ctx);
  },
  async executeMessage(message, [page = '1'], ctx) {
    if (!message.inGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    const { text, sounds } = header(message.guild, Number.parseInt(page, 10) || 0, ctx);
    await message.reply({ content: text, allowedMentions: { parse: [] } });
    await postSounds(message.channel, sounds, ctx);
  },
});
