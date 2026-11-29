import { type VoiceConnection, VoiceConnectionStatus } from '@discordjs/voice';
import {
  type BotContext,
  leaveVoice,
  playSound,
  type SpeechEvent,
  sendMessage,
  startListening,
  stopListening,
} from '@zedboard/core';
import type { Guild, SendableChannels } from 'discord.js';
import { countListeners } from '../sounds/random-player.ts';
import { soundStore, type Trigger } from '../sounds/store.ts';
import { countOccurrences, normalizeSpeech } from './match.ts';

/** Délai minimal entre deux lectures d'un même déclencheur, pour éviter les rafales. */
const COOLDOWN_MS = 3_000;
/** Fréquence de vérification du salon vocal (déconnexion s'il est vide). */
const EMPTY_CHECK_MS = 60_000;

export interface TriggerListeningOptions {
  /** URL du serveur Vosk. */
  voskUrl: string;
  /** Si défini, chaque phrase reconnue y est écrite (transcription en direct). */
  transcriptChannel?: SendableChannels;
}

// Vérification du salon vide, par connexion
const emptyChecks = new WeakMap<VoiceConnection, { timer: NodeJS.Timeout; onDestroyed(): void }>();

/**
 * Écoute le salon vocal et joue le son associé dès qu'un déclencheur est prononcé.
 * Les déclencheurs sont relus à chaque phrase : /trigger add s'applique sans relancer.
 * Renvoie false si l'écoute est déjà lancée.
 */
export function startTriggerListening(
  connection: VoiceConnection,
  guild: Guild,
  ctx: BotContext,
  { voskUrl, transcriptChannel }: TriggerListeningOptions,
): boolean {
  // Par personne : nombre d'occurrences de chaque déclencheur déjà jouées dans la phrase en cours.
  // La transcription d'une phrase arrive par morceaux qui se complètent : sans ce compte,
  // un même mot serait joué à chaque nouvelle hypothèse.
  const played = new Map<string, Map<number, number>>();
  const lastPlayedAt = new Map<number, number>();

  const play = (trigger: Trigger) => {
    const now = Date.now();
    if (now - (lastPlayedAt.get(trigger.id) ?? 0) < COOLDOWN_MS) return;
    lastPlayedAt.set(trigger.id, now);

    const sound = soundStore().get(guild.id, trigger.soundId);
    if (!sound) return;
    ctx.logger.info(`« ${trigger.phrase} » entendu sur ${guild.name} : son #${sound.id}`);
    playSound(connection, soundStore().pathOf(sound)).catch((error) =>
      ctx.logger.warn(`Lecture du son #${sound.id} (${sound.name}) impossible`, error),
    );
  };

  const onSpeech = ({ userId, text, final }: SpeechEvent) => {
    const spoken = normalizeSpeech(text);
    const counts = played.get(userId) ?? new Map<number, number>();
    played.set(userId, counts);

    for (const trigger of soundStore().listTriggers(guild.id)) {
      const count = countOccurrences(spoken, trigger.key);
      if (count <= (counts.get(trigger.id) ?? 0)) continue;
      counts.set(trigger.id, count);
      play(trigger);
    }

    if (!final) return;
    played.delete(userId);
    ctx.logger.debug(`Transcription sur ${guild.name} (${userId}) : ${text}`);
    if (transcriptChannel) {
      const name = guild.members.cache.get(userId)?.displayName ?? 'Inconnu';
      sendMessage(transcriptChannel, {
        content: `🗣️ **${name}** : ${text}`,
        allowedMentions: { parse: [] },
      }).catch((error) => ctx.logger.warn('Envoi de la transcription impossible', error));
    }
  };

  const started = startListening(connection, {
    voskUrl,
    onSpeech,
    onError: (error) => ctx.logger.warn(`Écoute sur ${guild.name}`, error),
    // Les autres bots (musique…) ne déclenchent rien
    ignoreUser: (userId) => ctx.client.users.cache.get(userId)?.bot ?? false,
  });
  if (!started) return false;

  const timer = setInterval(() => {
    if (countListeners(connection, guild) > 0) return;
    ctx.logger.info(`Salon vocal vide sur ${guild.name} : déconnexion`);
    leaveVoice(guild); // détruit la connexion, ce qui arrête l'écoute
  }, EMPTY_CHECK_MS);
  const onDestroyed = () => stopTriggerListening(connection);
  emptyChecks.set(connection, { timer, onDestroyed });
  connection.once(VoiceConnectionStatus.Destroyed, onDestroyed);
  return true;
}

/** Arrête l'écoute. Renvoie false si elle n'était pas lancée. */
export function stopTriggerListening(connection: VoiceConnection): boolean {
  const check = emptyChecks.get(connection);
  if (check) {
    emptyChecks.delete(connection);
    clearInterval(check.timer);
    connection.off(VoiceConnectionStatus.Destroyed, check.onDestroyed);
  }
  return stopListening(connection);
}
