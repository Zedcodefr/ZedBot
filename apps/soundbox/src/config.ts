import type { ChannelSetting, TextSetting } from '@zedboard/commands';
import { type BotContext, sendMessage, UserError } from '@zedboard/core';
import { formatDuration, parseDuration } from './duration.ts';
import { syncSoundChannel } from './sounds/library.ts';

declare module '@zedboard/core' {
  interface GuildConfig {
    /** Salon où les membres déposent leurs sons. */
    soundChannelId?: string;
    /** Temps moyen entre deux sons aléatoires, en secondes. */
    soundIntervalSeconds?: number;
  }
}

export const DEFAULT_INTERVAL_SECONDS = 5 * 60;
export const MIN_INTERVAL_SECONDS = 10;
export const MAX_INTERVAL_SECONDS = 24 * 3600;

/** Temps moyen entre deux sons aléatoires sur ce serveur, en secondes. */
export const getInterval = (guildId: string, ctx: BotContext) =>
  ctx.config.get(guildId).soundIntervalSeconds ?? DEFAULT_INTERVAL_SECONDS;

export const soundChannelSetting: ChannelSetting = {
  kind: 'channel',
  key: 'soundChannelId',
  label: 'Salon des sons',
  noneLabel: 'aucun',
  async onChange(channel, guild, ctx) {
    if (!channel) return;
    await sendMessage(
      channel,
      '🔊 Déposez vos sons dans ce salon (fichiers audio ou vidéo) : ils seront joués au hasard avec `/random start`.',
    );
    // Les sons déjà postés dans le salon sont importés aussi
    const imported = await syncSoundChannel(guild, ctx);
    if (imported > 0) ctx.logger.info(`${imported} son(s) importé(s) depuis #${channel.name}`);
  },
};

export const intervalSetting: TextSetting = {
  kind: 'text',
  id: 'interval',
  label: 'Intervalle moyen',
  hint: 'Temps moyen entre deux sons : 30s, 5m, 2m30s, 1h30… (un nombre seul = minutes)',
  maxLength: 12,
  get: (guild, ctx) => formatDuration(getInterval(guild.id, ctx)).replaceAll(' ', ''),
  display: (guild, ctx) => formatDuration(getInterval(guild.id, ctx)),
  set(value, guild, ctx) {
    const seconds = parseDuration(value);
    if (seconds === undefined) {
      throw new UserError('Durée non reconnue. Exemples : 30s, 5m, 2m30s, 1h30.');
    }
    if (seconds < MIN_INTERVAL_SECONDS || seconds > MAX_INTERVAL_SECONDS) {
      throw new UserError(
        `L'intervalle doit être compris entre ${formatDuration(MIN_INTERVAL_SECONDS)} et ${formatDuration(MAX_INTERVAL_SECONDS)}.`,
      );
    }
    ctx.config.update(guild.id, {
      soundIntervalSeconds: seconds === DEFAULT_INTERVAL_SECONDS ? undefined : seconds,
    });
    return `Un son toutes les ${formatDuration(seconds)} en moyenne.`;
  },
};
