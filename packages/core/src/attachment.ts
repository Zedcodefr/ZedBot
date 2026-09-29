import { mkdir, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import {
  type Attachment,
  type ChatInputCommandInteraction,
  PermissionFlagsBits,
  type PermissionResolvable,
} from 'discord.js';
import { UserError } from './errors.ts';

export interface DownloadOptions {
  /** Taille maximale acceptée, en octets. Par défaut : 25 Mo. */
  maxBytes?: number;
  /**
   * Types MIME acceptés. Une entrée finissant par "/" accepte toute la famille
   * (ex. ['image/', 'application/pdf']). Par défaut : tous.
   */
  contentTypes?: string[];
  /** Extensions acceptées, sans le point (ex. ['png', 'jpg']). Par défaut : toutes. */
  extensions?: string[];
  /** Délai maximal du téléchargement, en ms. Par défaut : 30 000. */
  timeoutMs?: number;
}

export interface DownloadedFile {
  name: string;
  contentType: string | null;
  size: number;
  data: Buffer;
}

const DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

const formatSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} Ko` : `${(bytes / 1024 / 1024).toFixed(1)} Mo`;

/**
 * Télécharge une pièce jointe Discord en mémoire, après avoir vérifié sa taille,
 * son type et son extension. Lève une `UserError` si le fichier est refusé.
 */
export async function downloadAttachment(
  attachment: Attachment,
  options: DownloadOptions = {},
): Promise<DownloadedFile> {
  const { maxBytes = DEFAULT_MAX_BYTES, timeoutMs = 30_000 } = options;
  validateAttachment(attachment, options, maxBytes);

  const response = await fetch(attachment.url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok || !response.body) {
    throw new Error(`Téléchargement de ${attachment.name} impossible (HTTP ${response.status})`);
  }

  // Lecture en flux avec plafond : on ne se fie pas uniquement à la taille annoncée
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > maxBytes) {
      throw new UserError(
        `${attachment.name} dépasse la taille maximale (${formatSize(maxBytes)}).`,
      );
    }
    chunks.push(chunk);
  }

  return {
    name: attachment.name,
    contentType: attachment.contentType,
    size,
    data: Buffer.concat(chunks),
  };
}

/**
 * Télécharge une pièce jointe et l'enregistre dans `directory` (créé si besoin).
 * Le nom du fichier est nettoyé et préfixé par l'ID de la pièce jointe pour éviter
 * les collisions. Renvoie le chemin du fichier écrit.
 */
export async function saveAttachment(
  attachment: Attachment,
  directory: string,
  options?: DownloadOptions,
): Promise<string> {
  const file = await downloadAttachment(attachment, options);
  await mkdir(directory, { recursive: true });

  const safeName = basename(file.name).replace(/[^\w.-]/g, '_');
  const path = join(directory, `${attachment.id}-${safeName}`);
  await writeFile(path, file.data);
  return path;
}

export interface UserDownloadOptions extends DownloadOptions {
  /**
   * Permission que l'utilisateur doit avoir dans le salon de la commande.
   * Par défaut : AttachFiles (« Joindre des fichiers »).
   */
  permission?: PermissionResolvable;
}

/**
 * Télécharge le fichier envoyé par l'utilisateur dans l'option `optionName` de la commande,
 * si l'utilisateur a le droit d'envoyer des fichiers dans ce salon (utilise `downloadAttachment`).
 * L'option doit être déclarée avec `.addAttachmentOption()`.
 */
export async function downloadUserAttachment(
  interaction: ChatInputCommandInteraction,
  optionName: string,
  { permission = PermissionFlagsBits.AttachFiles, ...options }: UserDownloadOptions = {},
): Promise<DownloadedFile> {
  // En serveur, les permissions calculées par Discord pour ce salon sont fournies avec l'interaction
  if (interaction.inGuild() && !interaction.memberPermissions.has(permission)) {
    throw new UserError("Tu n'as pas le droit d'envoyer des fichiers dans ce salon.");
  }

  const attachment = interaction.options.getAttachment(optionName);
  if (!attachment) {
    throw new UserError('Aucun fichier fourni.');
  }

  return downloadAttachment(attachment, options);
}

function validateAttachment(attachment: Attachment, options: DownloadOptions, maxBytes: number) {
  if (attachment.size > maxBytes) {
    throw new UserError(
      `${attachment.name} fait ${formatSize(attachment.size)}, la taille maximale est ${formatSize(maxBytes)}.`,
    );
  }

  const { contentTypes, extensions } = options;
  if (contentTypes) {
    const type = attachment.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
    const allowed = contentTypes.some((t) => (t.endsWith('/') ? type.startsWith(t) : type === t));
    if (!allowed) {
      throw new UserError(`Type de fichier non accepté (${type || 'inconnu'}).`);
    }
  }

  if (extensions) {
    const ext = extname(attachment.name).slice(1).toLowerCase();
    if (!extensions.map((e) => e.toLowerCase()).includes(ext)) {
      throw new UserError(
        `Extension non acceptée. Extensions possibles : ${extensions.join(', ')}.`,
      );
    }
  }
}
