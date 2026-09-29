import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';
import { syncSoundChannel } from '../sounds/library.ts';

/** Au démarrage : importe les sons postés pendant que le bot était hors ligne. */
export default defineEvent({
  name: Events.ClientReady,
  once: true,
  async execute(ctx, client) {
    for (const guild of client.guilds.cache.values()) {
      try {
        const imported = await syncSoundChannel(guild, ctx);
        if (imported > 0) ctx.logger.info(`${imported} nouveau(x) son(s) sur ${guild.name}`);
      } catch (error) {
        ctx.logger.error(`Synchronisation des sons de ${guild.name} impossible`, error);
      }
    }
  },
});
