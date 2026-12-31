import { UserError } from '@zedboard/core';

export const MAX_THEMES = 10;
export const MAX_THEME_LENGTH = 50;

/** Analyse une liste de thèmes séparés par des virgules, sans entrées vides ni doublons (§F1.2, §F1.3). */
export function parseThemes(input: string): string[] {
  const themes = new Map<string, string>();
  for (const part of input.split(',')) {
    const theme = part.trim();
    const key = theme.toLowerCase();
    if (theme && !themes.has(key)) themes.set(key, theme);
  }

  if (themes.size === 0) {
    throw new UserError('Donne au moins un thème, par exemple : `films, métiers, plats`.');
  }
  if (themes.size > MAX_THEMES) {
    throw new UserError(`Trop de thèmes : ${themes.size} donnés, ${MAX_THEMES} au maximum.`);
  }
  if ([...themes.values()].some((theme) => theme.length > MAX_THEME_LENGTH)) {
    throw new UserError(`Un thème est trop long : ${MAX_THEME_LENGTH} caractères au maximum.`);
  }
  return [...themes.values()];
}
