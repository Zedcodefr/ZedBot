import { type VoiceConnection, VoiceConnectionStatus } from '@discordjs/voice';
import { type BotContext, leaveVoice, playSound, stopSound } from '@zedboard/core';
import type { Guild } from 'discord.js';
import { getInterval } from '../config.ts';
import { soundStore } from './store.ts';

/** Délai minimal entre deux sons, en secondes, pour éviter les rafales. */
const MIN_DELAY_SECONDS = 3;
/** Délai maximal, en multiple de la moyenne, pour éviter les silences interminables. */
const MAX_DELAY_FACTOR = 5;

interface Session {
  timer?: NodeJS.Timeout;
  lastSoundId?: number;
  onDestroyed: () => void;
}

// Une session par connexion vocale : elle s'arrête d'elle-même quand le bot quitte le salon
const sessions = new WeakMap<VoiceConnection, Session>();

/** Nombre de membres (hors bots) dans le salon vocal de la connexion. */
export function countListeners(connection: VoiceConnection, guild: Guild): number {
  const channel = guild.channels.cache.get(connection.joinConfig.channelId ?? '');
  return channel?.isVoiceBased() ? channel.members.filter((m) => !m.user.bot).size : 0;
}

/**
 * Délai avant le prochain son, en ms. Loi exponentielle : les sons arrivent au hasard,
 * sans rythme prévisible, avec `meanSeconds` d'écart en moyenne.
 */
export function randomDelayMs(meanSeconds: number): number {
  const seconds = -Math.log(1 - Math.random()) * meanSeconds;
  return Math.min(Math.max(seconds, MIN_DELAY_SECONDS), meanSeconds * MAX_DELAY_FACTOR) * 1000;
}

/**
 * Lance les sons aléatoires sur cette connexion. L'intervalle est relu avant chaque son :
 * un changement dans /config s'applique sans relancer. Renvoie false si déjà en cours.
 */
export function startRandomSounds(
  connection: VoiceConnection,
  guild: Guild,
  ctx: BotContext,
): boolean {
  if (sessions.has(connection)) return false;

  const session: Session = { onDestroyed: () => stopRandomSounds(connection) };
  sessions.set(connection, session);
  connection.once(VoiceConnectionStatus.Destroyed, session.onDestroyed);

  const schedule = () => {
    session.timer = setTimeout(() => void tick(), randomDelayMs(getInterval(guild.id, ctx)));
  };

  const tick = async () => {
    if (sessions.get(connection) !== session) return;

    // Plus personne dans le salon : inutile de continuer
    if (countListeners(connection, guild) === 0) {
      ctx.logger.info(`Salon vocal vide sur ${guild.name} : déconnexion`);
      leaveVoice(guild); // détruit la connexion, ce qui arrête la session
      return;
    }

    const sound = soundStore().pickRandom(guild.id, session.lastSoundId);
    if (sound) {
      session.lastSoundId = sound.id;
      ctx.logger.debug(`Son aléatoire sur ${guild.name} : #${sound.id} ${sound.name}`);
      try {
        // On attend la fin du son : l'intervalle court entre deux sons, pas entre deux débuts
        await playSound(connection, soundStore().pathOf(sound));
      } catch (error) {
        ctx.logger.warn(`Lecture du son #${sound.id} (${sound.name}) impossible`, error);
      }
    }

    if (sessions.get(connection) === session) schedule();
  };

  schedule();
  return true;
}

/** Arrête les sons aléatoires (et le son en cours). Renvoie false s'ils n'étaient pas lancés. */
export function stopRandomSounds(connection: VoiceConnection): boolean {
  const session = sessions.get(connection);
  if (!session) return false;

  sessions.delete(connection);
  clearTimeout(session.timer);
  connection.off(VoiceConnectionStatus.Destroyed, session.onDestroyed);
  stopSound(connection);
  return true;
}
