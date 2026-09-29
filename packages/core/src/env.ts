import { z } from 'zod';

/** Variables communes à tous les bots. */
export const baseEnvSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  /** Si défini, les commandes sont déployées sur ce serveur uniquement (instantané, idéal en dev). */
  DISCORD_GUILD_ID: z.string().min(1).optional(),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /** Dossier des données persistantes (base SQLite…), relatif au dossier du bot. */
  DATA_DIR: z.string().default('data'),
});

/**
 * Valide `process.env` avec le schéma donné et quitte proprement en cas d'erreur.
 * Un bot peut étendre le schéma de base : `loadEnv(baseEnvSchema.extend({ ... }))`.
 */
export function loadEnv<T extends z.ZodType>(schema: T): z.infer<T> {
  // Une ligne `VAR=` vide dans le .env est traitée comme absente
  const env = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
  const result = schema.safeParse(env);
  if (!result.success) {
    console.error(`Variables d’environnement invalides :\n${z.prettifyError(result.error)}`);
    process.exit(1);
  }
  return result.data;
}
