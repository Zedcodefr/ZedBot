/**
 * Lit une durée saisie par un utilisateur et la renvoie en secondes.
 * Formats acceptés : « 5 » (minutes), « 45s », « 5m », « 5min », « 2m30s », « 1h », « 1h30 ».
 * Renvoie undefined si le format n'est pas reconnu.
 */
export function parseDuration(input: string): number | undefined {
  const text = input.toLowerCase().replace(/\s+/g, '');
  if (/^\d+$/.test(text)) return Number(text) * 60;
  // « 1h30 » : minutes sans unité, seulement juste après les heures
  const short = /^(\d+)h(\d+)$/.exec(text);
  if (short) return Number(short[1]) * 3600 + Number(short[2]) * 60;

  const match = /^(?:(\d+)h)?(?:(\d+)(?:min|m))?(?:(\d+)s)?$/.exec(text);
  if (!match || text === '') return undefined;
  const [, hours = '0', minutes = '0', seconds = '0'] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/** Affiche une durée en secondes : « 45 s », « 5 min », « 2 min 30 s », « 1 h 30 min ». */
export function formatDuration(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.round(totalSeconds % 60);
  const parts = [
    hours > 0 ? `${hours} h` : '',
    minutes > 0 ? `${minutes} min` : '',
    seconds > 0 ? `${seconds} s` : '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : '0 s';
}
