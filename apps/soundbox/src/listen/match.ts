/**
 * Normalise un texte pour le comparer à la transcription : minuscules, sans accents,
 * ponctuation et apostrophes remplacées par des espaces.
 * « L'Été ! » → « l ete »
 */
export function normalizeSpeech(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '') // accents
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Nombre d'occurrences de `key` dans `text` (tous deux normalisés), en mots entiers :
 * « chat » est trouvé dans « le chat dort », pas dans « le château ».
 */
export function countOccurrences(text: string, key: string): number {
  if (!key) return 0;
  const haystack = ` ${text} `;
  const needle = ` ${key} `;
  let count = 0;
  // Pas de chevauchement : on repart juste avant l'espace final de l'occurrence trouvée
  for (
    let i = haystack.indexOf(needle);
    i !== -1;
    i = haystack.indexOf(needle, i + needle.length - 1)
  ) {
    count++;
  }
  return count;
}
