import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UserError } from '@zedboard/core';
import { parseThemes } from './themes.ts';

const list = (count: number) => Array.from({ length: count }, (_, i) => `thème ${i}`).join(',');

test('§F1.2 retire les espaces, les entrées vides et les doublons sans tenir compte de la casse', () => {
  assert.deepEqual(parseThemes('  films, Métiers ,, FILMS,plats de fête , métiers,'), [
    'films',
    'Métiers',
    'plats de fête',
  ]);
});

test('§F1.3 accepte de 1 à 10 thèmes', () => {
  assert.equal(parseThemes(list(1)).length, 1);
  assert.equal(parseThemes(list(10)).length, 10);
  assert.equal(parseThemes(`${list(10)},THÈME 0`).length, 10, 'les doublons ne comptent pas');
  assert.throws(() => parseThemes(list(11)), UserError);
  assert.throws(() => parseThemes(' , ,'), UserError);
});

test('§F1.3 limite un thème à 50 caractères', () => {
  assert.deepEqual(parseThemes(` ${'a'.repeat(50)} `), ['a'.repeat(50)]);
  assert.throws(() => parseThemes('a'.repeat(51)), UserError);
});
