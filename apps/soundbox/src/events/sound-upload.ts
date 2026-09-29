import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';
import { importMessage } from '../sounds/library.ts';

/** Importe les fichiers audio postés dans le salon des sons. */
export default defineEvent({
  name: Events.MessageCreate,
  async execute(ctx, message) {
    if (!message.inGuild() || message.author.bot || message.attachments.size === 0) return;
    if (message.channelId !== ctx.config.get(message.guildId).soundChannelId) return;
    // Le salon des sons peut aussi être celui des commandes : §play n'ajoute pas de son
    if (message.content.startsWith(ctx.config.getPrefix(message.guildId))) return;

    const { imported, rejected } = await importMessage(message, ctx);
    if (imported.length > 0) {
      await message.react('🔊').catch(() => {});
    }
    if (rejected.length > 0) {
      await message.reply(`❌ ${rejected.join('\n')}`).catch(() => {});
    }
  },
});
