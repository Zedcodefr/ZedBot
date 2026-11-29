import { baseEnvSchema, loadEnv } from '@zedboard/core';
import { z } from 'zod';

export const env = loadEnv(
  baseEnvSchema.extend({
    /**
     * Serveur de reconnaissance vocale Vosk (voir docker/vosk), ex. ws://vosk:2700.
     * Sans cette variable, /listen est désactivée.
     */
    VOSK_URL: z
      .string()
      .regex(/^wss?:\/\/\S+$/, 'URL WebSocket attendue (ws://hôte:port)')
      .optional(),
  }),
);
