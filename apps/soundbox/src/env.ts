import { baseEnvSchema, loadEnv } from '@zedboard/core';

// Ajoute ici les variables propres à ce bot : baseEnvSchema.extend({ MA_VAR: z.string() })
export const env = loadEnv(baseEnvSchema);
