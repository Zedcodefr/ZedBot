import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Configuration d'un serveur, stockée en JSON.
 * Un bot peut y ajouter ses propres clés par déclaration :
 *   declare module '@zedboard/core' { interface GuildConfig { welcomeChannelId?: string } }
 */
export interface GuildConfig {
  /** Seul salon où les commandes sont acceptées. Non défini : commandes acceptées partout. */
  botChannelId?: string;
  /** Préfixe des commandes par message. Non défini : DEFAULT_PREFIX. */
  prefix?: string;
}

/** Préfixe utilisé tant qu'un serveur n'en a pas configuré un autre. */
export const DEFAULT_PREFIX = '§';

export const PREFIX_MAX_LENGTH = 5;

/** Renvoie un message d'erreur si le préfixe est invalide, sinon undefined. */
export function validatePrefix(prefix: string): string | undefined {
  if (prefix.length === 0 || prefix.length > PREFIX_MAX_LENGTH) {
    return `Le préfixe doit faire entre 1 et ${PREFIX_MAX_LENGTH} caractères.`;
  }
  if (/\s/.test(prefix)) return 'Le préfixe ne peut pas contenir d’espace.';
  if (prefix.includes('`')) return 'Le préfixe ne peut pas contenir d’accent grave (`).';
  if (prefix.startsWith('/'))
    return 'Le préfixe ne peut pas commencer par « / », réservé aux slash commands.';
  return undefined;
}

export interface GuildConfigStore {
  get(guildId: string): GuildConfig;
  /** Préfixe du serveur (ou DEFAULT_PREFIX). Sans serveur (MP) : DEFAULT_PREFIX. */
  getPrefix(guildId: string | null): string;
  /** Fusionne `patch` dans la config existante. Une clé à `undefined` est supprimée. */
  update(guildId: string, patch: Partial<GuildConfig>): GuildConfig;
  delete(guildId: string): void;
  close(): void;
}

/** Ouvre (ou crée) la base SQLite des configurations. `path` peut valoir ':memory:'. */
export function createGuildConfigStore(path: string): GuildConfigStore {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS guild_config (
      guild_id   TEXT PRIMARY KEY,
      data       TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `);

  const select = db.prepare('SELECT data FROM guild_config WHERE guild_id = ?');
  const upsert = db.prepare(`
    INSERT INTO guild_config (guild_id, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT (guild_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `);
  const remove = db.prepare('DELETE FROM guild_config WHERE guild_id = ?');

  const get = (guildId: string): GuildConfig => {
    const row = select.get(guildId) as { data: string } | undefined;
    return row ? JSON.parse(row.data) : {};
  };

  return {
    get,
    getPrefix: (guildId) => (guildId && get(guildId).prefix) || DEFAULT_PREFIX,
    update(guildId, patch) {
      // JSON.stringify ignore les clés à undefined : elles disparaissent de la config
      const next: GuildConfig = JSON.parse(JSON.stringify({ ...get(guildId), ...patch }));
      upsert.run(guildId, JSON.stringify(next), Date.now());
      return next;
    },
    delete(guildId) {
      remove.run(guildId);
    },
    close() {
      db.close();
    },
  };
}
