import { createBot } from '@zedboard/core';
import { GatewayIntentBits, Partials } from 'discord.js';
import { commands } from './commands/index.ts';
import { env } from './env.ts';
import { events } from './events/index.ts';

const bot = createBot({
  name: 'soundbox',
  token: env.DISCORD_TOKEN,
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    // Commandes par préfixe. MessageContent est privilégié : à activer sur le portail (onglet Bot)
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    // Suppression des sons par réaction ❌
    GatewayIntentBits.GuildMessageReactions,
  ],
  // Réactions sur des messages hors cache (postés avant le démarrage du bot)
  clientOptions: { partials: [Partials.Message, Partials.Reaction, Partials.User] },
  commands,
  events,
  logLevel: env.LOG_LEVEL,
  dataDir: env.DATA_DIR,
});

await bot.start();
