import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { env } from '../env.ts';

export interface Sound {
  id: number;
  guildId: string;
  /** Message du salon des sons qui contenait le fichier. */
  messageId: string;
  channelId: string;
  attachmentId: string;
  authorId: string;
  name: string;
  /** Nom du fichier dans le dossier du serveur. */
  file: string;
  size: number;
  createdAt: number;
}

export type NewSound = Omit<Sound, 'id' | 'createdAt'>;

export interface SoundStore {
  /** Dossier des fichiers d'un serveur. */
  directory(guildId: string): string;
  /** Chemin du fichier d'un son. */
  pathOf(sound: Sound): string;
  /** La pièce jointe a déjà été importée (même si le son a été supprimé depuis). */
  hasAttachment(attachmentId: string): boolean;
  add(sound: NewSound): Sound;
  count(guildId: string): number;
  /** Sons du serveur, du plus ancien au plus récent. */
  list(guildId: string, offset: number, limit: number): Sound[];
  /** Son au hasard, différent de `excludeId` si possible. */
  pickRandom(guildId: string, excludeId?: number): Sound | undefined;
  /** Sons liés à un message : message d'origine, ou message de la liste (/sounds). */
  findByMessage(messageId: string): Sound[];
  /** Associe un message de la liste à un son, pour la suppression par réaction. */
  linkMessage(messageId: string, soundId: number): void;
  /** Supprime le son et son fichier. */
  remove(sound: Sound): Promise<void>;
}

interface Row {
  id: number;
  guild_id: string;
  message_id: string;
  channel_id: string;
  attachment_id: string;
  author_id: string;
  name: string;
  file: string;
  size: number;
  created_at: number;
}

const toSound = (row: Row): Sound => ({
  id: row.id,
  guildId: row.guild_id,
  messageId: row.message_id,
  channelId: row.channel_id,
  attachmentId: row.attachment_id,
  authorId: row.author_id,
  name: row.name,
  file: row.file,
  size: row.size,
  createdAt: row.created_at,
});

/**
 * Bibliothèque de sons : métadonnées en SQLite (`<dataDir>/sounds.sqlite`),
 * fichiers dans `<dataDir>/sounds/<guildId>/`.
 * Un son supprimé garde sa ligne (deleted_at) pour ne pas être réimporté depuis l'historique.
 */
export function createSoundStore(dataDir: string): SoundStore {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'sounds.sqlite'));
  db.exec(`
    CREATE TABLE IF NOT EXISTS sounds (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id      TEXT NOT NULL,
      message_id    TEXT NOT NULL,
      channel_id    TEXT NOT NULL,
      attachment_id TEXT NOT NULL UNIQUE,
      author_id     TEXT NOT NULL,
      name          TEXT NOT NULL,
      file          TEXT NOT NULL,
      size          INTEGER NOT NULL,
      created_at    INTEGER NOT NULL,
      deleted_at    INTEGER
    );
    CREATE INDEX IF NOT EXISTS sounds_guild ON sounds (guild_id, deleted_at);
    CREATE INDEX IF NOT EXISTS sounds_message ON sounds (message_id);
    CREATE TABLE IF NOT EXISTS sound_messages (
      message_id TEXT PRIMARY KEY,
      sound_id   INTEGER NOT NULL
    );
  `);

  const active = 'deleted_at IS NULL';
  const stmt = {
    has: db.prepare('SELECT 1 FROM sounds WHERE attachment_id = ?'),
    insert: db.prepare(`
      INSERT INTO sounds (guild_id, message_id, channel_id, attachment_id, author_id, name, file, size, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *
    `),
    count: db.prepare(`SELECT COUNT(*) AS n FROM sounds WHERE guild_id = ? AND ${active}`),
    list: db.prepare(
      `SELECT * FROM sounds WHERE guild_id = ? AND ${active} ORDER BY id LIMIT ? OFFSET ?`,
    ),
    random: db.prepare(
      `SELECT * FROM sounds WHERE guild_id = ? AND ${active} AND id != ? ORDER BY random() LIMIT 1`,
    ),
    byMessage: db.prepare(`
      SELECT * FROM sounds WHERE ${active} AND (
        message_id = ? OR id IN (SELECT sound_id FROM sound_messages WHERE message_id = ?)
      )
    `),
    link: db.prepare('INSERT OR REPLACE INTO sound_messages (message_id, sound_id) VALUES (?, ?)'),
    remove: db.prepare('UPDATE sounds SET deleted_at = ? WHERE id = ?'),
  };

  const directory = (guildId: string) => join(dataDir, 'sounds', guildId);

  return {
    directory,
    pathOf: (sound) => join(directory(sound.guildId), sound.file),
    hasAttachment: (attachmentId) => stmt.has.get(attachmentId) !== undefined,
    add(sound) {
      const row = stmt.insert.get(
        sound.guildId,
        sound.messageId,
        sound.channelId,
        sound.attachmentId,
        sound.authorId,
        sound.name,
        sound.file,
        sound.size,
        Date.now(),
      ) as unknown as Row;
      return toSound(row);
    },
    count: (guildId) => (stmt.count.get(guildId) as { n: number }).n,
    list: (guildId, offset, limit) =>
      (stmt.list.all(guildId, limit, offset) as unknown as Row[]).map(toSound),
    pickRandom(guildId, excludeId = -1) {
      const row = (stmt.random.get(guildId, excludeId) ?? stmt.random.get(guildId, -1)) as
        | Row
        | undefined;
      return row && toSound(row);
    },
    findByMessage: (messageId) =>
      (stmt.byMessage.all(messageId, messageId) as unknown as Row[]).map(toSound),
    linkMessage(messageId, soundId) {
      stmt.link.run(messageId, soundId);
    },
    async remove(sound) {
      stmt.remove.run(Date.now(), sound.id);
      await rm(join(directory(sound.guildId), sound.file), { force: true });
    },
  };
}

let store: SoundStore | undefined;

/** Bibliothèque du bot, ouverte au premier appel (le déploiement des commandes n'y touche pas). */
export function soundStore(): SoundStore {
  store ??= createSoundStore(env.DATA_DIR);
  return store;
}
