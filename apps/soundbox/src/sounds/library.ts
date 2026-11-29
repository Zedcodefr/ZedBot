import { basename, extname } from 'node:path';
import { type BotContext, type DownloadOptions, saveAttachment, UserError } from '@zedboard/core';
import {
  type Attachment,
  type Guild,
  type Message,
  PermissionFlagsBits,
  type TextBasedChannel,
} from 'discord.js';
import { type Sound, soundStore } from './store.ts';

// Audio et vidéo (la piste audio est extraite par FFmpeg à la lecture)
const fileOptions: DownloadOptions = {
  contentTypes: ['audio/', 'video/'],
  maxBytes: 25 * 1024 * 1024,
};

/** Nombre maximal de messages relus dans l'historique du salon des sons. */
const SYNC_LIMIT = 1000;

const isSoundFile = (attachment: Attachment) =>
  /^(audio|video)\//.test(attachment.contentType ?? '');

export interface ImportResult {
  imported: Sound[];
  /** Fichiers refusés, avec la raison (taille, type…). */
  rejected: string[];
}

/** Importe les fichiers audio d'un message du salon des sons. Les fichiers déjà connus sont ignorés. */
export async function importMessage(
  message: Message<true>,
  ctx: BotContext,
): Promise<ImportResult> {
  const store = soundStore();
  const result: ImportResult = { imported: [], rejected: [] };

  for (const attachment of message.attachments.values()) {
    if (!isSoundFile(attachment) || store.hasAttachment(attachment.id)) continue;

    try {
      const path = await saveAttachment(attachment, store.directory(message.guildId), fileOptions);
      const sound = store.add({
        guildId: message.guildId,
        messageId: message.id,
        channelId: message.channelId,
        attachmentId: attachment.id,
        authorId: message.author.id,
        name: basename(attachment.name, extname(attachment.name)).slice(0, 100),
        file: basename(path),
        size: attachment.size,
      });
      result.imported.push(sound);
      ctx.logger.info(`Son #${sound.id} ajouté sur ${message.guild.name} : ${attachment.name}`);
    } catch (error) {
      if (!(error instanceof UserError)) {
        ctx.logger.error(`Import de ${attachment.name} impossible`, error);
      }
      result.rejected.push(
        error instanceof UserError ? error.message : `${attachment.name} : import impossible.`,
      );
    }
  }
  return result;
}

/**
 * Importe les sons postés dans le salon des sons pendant que le bot était absent
 * (ou avant que le salon soit configuré). Renvoie le nombre de sons importés.
 */
export async function syncSoundChannel(guild: Guild, ctx: BotContext): Promise<number> {
  const channelId = ctx.config.get(guild.id).soundChannelId;
  const channel = channelId ? await guild.channels.fetch(channelId).catch(() => null) : null;
  if (!channel?.isTextBased()) return 0;

  const me = guild.members.me;
  const canRead =
    me &&
    channel
      .permissionsFor(me)
      .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]);
  if (!canRead) {
    ctx.logger.warn(`Impossible de lire l'historique de #${channel.name} sur ${guild.name}`);
    return 0;
  }

  const messages = await fetchHistory(channel, SYNC_LIMIT);
  let imported = 0;
  // Du plus ancien au plus récent : les numéros des sons suivent l'ordre d'envoi
  for (const message of messages.reverse()) {
    if (!message.inGuild() || message.author.bot) continue;
    imported += (await importMessage(message, ctx)).imported.length;
  }
  return imported;
}

async function fetchHistory(channel: TextBasedChannel, limit: number): Promise<Message[]> {
  const messages: Message[] = [];
  let before: string | undefined;
  while (messages.length < limit) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    messages.push(...batch.values());
    before = batch.lastKey();
    if (batch.size < 100 || !before) break;
  }
  return messages;
}

/** Message d'erreur quand le serveur n'a encore aucun son. */
export function noSoundsMessage(guildId: string, ctx: BotContext) {
  const { soundChannelId } = ctx.config.get(guildId);
  return soundChannelId
    ? `Aucun son pour l'instant : dépose des fichiers audio dans <#${soundChannelId}>.`
    : "Aucun son pour l'instant. Un admin doit d'abord choisir le salon des sons avec /config.";
}

/** L'utilisateur peut supprimer le son (ou le déclencheur) : c'est son auteur, ou il peut gérer les messages. */
export async function canDelete(item: { authorId: string }, userId: string, guild: Guild) {
  if (item.authorId === userId) return true;
  const member = await guild.members.fetch(userId).catch(() => null);
  return member?.permissions.has(PermissionFlagsBits.ManageMessages) ?? false;
}
