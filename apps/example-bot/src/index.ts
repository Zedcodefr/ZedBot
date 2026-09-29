import { createBot } from '@zedboard/core';
import { GatewayIntentBits } from 'discord.js';
import { commands } from './commands/index.ts';
import { env } from './env.ts';
import { events } from './events/index.ts';

const bot = createBot({
  name: 'example-bot',
  token: env.DISCORD_TOKEN,
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    // Commandes par préfixe. MessageContent est privilégié : à activer sur le portail (onglet Bot)
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
  commands,
  events,
  logLevel: env.LOG_LEVEL,
  dataDir: env.DATA_DIR,
});

await bot.start();
