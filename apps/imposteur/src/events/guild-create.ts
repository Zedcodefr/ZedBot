import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';

export default defineEvent({
  name: Events.GuildCreate,
  execute({ logger }, guild) {
    logger.info(`Ajouté au serveur ${guild.name} (${guild.id})`);
  },
});
