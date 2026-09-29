import {
  type Client,
  GuildMember,
  type Message,
  type MessageCreateOptions,
  PermissionFlagsBits,
  type SendableChannels,
  User,
} from 'discord.js';
import { UserError } from './errors.ts';

/** Salon textuel (salon, fil, salon vocal, MP…) ou utilisateur/membre (message privé). */
export type MessageTarget = SendableChannels | User | GuildMember;

/** Limite de caractères d'un message Discord. */
export const MESSAGE_MAX_LENGTH = 2000;

/**
 * Par défaut, seuls les utilisateurs mentionnés sont notifiés :
 * pas de @everyone, @here ni de rôle par accident. Surchargeable via `allowedMentions`.
 */
const defaultAllowedMentions: MessageCreateOptions['allowedMentions'] = { parse: ['users'] };

/**
 * Envoie un message dans un salon ou en message privé.
 * - vérifie que le bot peut écrire dans le salon (sinon lève une `UserError`) ;
 * - découpe automatiquement un texte de plus de 2000 caractères en plusieurs messages
 *   (embeds, fichiers et composants sont joints au dernier) ;
 * - renvoie la liste des messages envoyés.
 */
export async function sendMessage(
  target: MessageTarget,
  message: string | MessageCreateOptions,
): Promise<Message[]> {
  const { content, ...rest } = typeof message === 'string' ? { content: message } : message;
  const options = { allowedMentions: defaultAllowedMentions, ...rest };

  if (!(target instanceof User || target instanceof GuildMember)) assertCanSend(target);

  const chunks = content ? splitMessage(content) : [];
  // Pas de texte : un seul envoi (embeds/fichiers seuls)
  if (chunks.length === 0) return [await target.send(options)];

  const sent: Message[] = [];
  for (const [i, chunk] of chunks.entries()) {
    const isLast = i === chunks.length - 1;
    sent.push(
      await target.send(
        isLast
          ? { ...options, content: chunk }
          : { content: chunk, allowedMentions: options.allowedMentions },
      ),
    );
  }
  return sent;
}

/** Comme `sendMessage`, à partir de l'ID d'un salon. */
export async function sendMessageToChannel(
  client: Client,
  channelId: string,
  message: string | MessageCreateOptions,
): Promise<Message[]> {
  const channel = await client.channels.fetch(channelId).catch(() => null);
  if (!channel?.isSendable()) {
    throw new UserError(`Le salon <#${channelId}> est introuvable ou n'accepte pas de messages.`);
  }
  return sendMessage(channel, message);
}

function assertCanSend(channel: SendableChannels) {
  if (channel.isDMBased()) return;

  const me = channel.guild.members.me;
  const required = [
    PermissionFlagsBits.ViewChannel,
    channel.isThread()
      ? PermissionFlagsBits.SendMessagesInThreads
      : PermissionFlagsBits.SendMessages,
  ];
  if (!me || !channel.permissionsFor(me).has(required)) {
    throw new UserError(`Je n'ai pas la permission d'écrire dans ${channel}.`);
  }
}

/**
 * Découpe un texte en morceaux de `max` caractères au plus, en coupant de préférence
 * sur un saut de ligne, sinon sur un espace, sinon au caractère près.
 */
export function splitMessage(text: string, max = MESSAGE_MAX_LENGTH): string[] {
  const chunks: string[] = [];
  let rest = text;

  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = window.lastIndexOf('\n');
    if (cut <= 0) cut = window.lastIndexOf(' ');
    if (cut <= 0) cut = max;

    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^[\n ]/, '');
  }

  if (rest.length > 0) chunks.push(rest);
  return chunks;
}
