/** Source de hasard : renvoie un nombre dans [0, 1[, comme `Math.random`. */
export type Random = () => number;

/** Tire un élément au hasard dans une liste non vide. */
export function pick<T>(items: readonly T[], random: Random): T {
  if (items.length === 0) throw new Error('Tirage dans une liste vide');
  return items[Math.floor(random() * items.length)] as T;
}

/** Renvoie une copie mélangée (Fisher-Yates). */
export function shuffle<T>(items: readonly T[], random: Random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}
