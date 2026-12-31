import { baseEnvSchema, loadEnv } from '@zedboard/core';
import { z } from 'zod';

export const env = loadEnv(
  baseEnvSchema.extend({
    /** Clé de l'API Claude, utilisée pour générer les paires de mots. */
    ANTHROPIC_API_KEY: z.string().min(1),
  }),
);
