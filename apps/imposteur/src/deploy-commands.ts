import { deployCommands } from '@zedboard/core';
import { commands } from './commands/index.ts';
import { env } from './env.ts';

// `deploy --clear` retire toutes les commandes de la cible (serveur ou global)
const clear = process.argv.includes('--clear');

await deployCommands({
  token: env.DISCORD_TOKEN,
  clientId: env.DISCORD_CLIENT_ID,
  guildId: env.DISCORD_GUILD_ID,
  commands: clear ? [] : commands,
});
