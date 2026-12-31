import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MESSAGE_MAX_LENGTH } from '@zedboard/core';
import { type GameView, MAX_PLAYERS } from '../game/index.ts';
import { gameMessage, lobbyMessage, secretMessage, solutionMessage } from './messages.ts';

const players = Array.from(
  { length: MAX_PLAYERS },
  (_, i) => `${1234567890123456700n + BigInt(i)}`,
);
const game = (theme: string): GameView => ({
  id: 'id',
  guildId: 'g',
  channelId: 'c',
  messageId: 'm',
  hostId: players[0] as string,
  themes: Array(10).fill(theme),
  players,
  state: 'en-cours',
  theme,
  order: players,
});

test('les messages les plus longs tiennent dans un message Discord', () => {
  for (const char of ['a', '*', '_', '`', '|', '~', '<', '\\', '[a](https://b.c)']) {
    const view = game(char.repeat(50).slice(0, 50));
    const longest = [
      lobbyMessage(view, 'x'.repeat(150)),
      gameMessage(view, { refused: players, reactionMissing: true }),
    ];
    for (const { content } of longest) assert.ok(content.length <= MESSAGE_MAX_LENGTH, char);
  }
});

test('le markdown et les mentions des joueurs et de l’IA sont neutralisés', () => {
  const text = '**gras** <@42> @everyone [lien](https://exemple.fr)';
  const messages = [
    lobbyMessage(game(text)),
    gameMessage(game(text)),
    secretMessage(text),
    solutionMessage({
      game: game(text),
      theme: text,
      impostorId: '1',
      impostorWord: text,
      commonWord: text,
    }),
  ];
  for (const { content, allowedMentions } of messages) {
    assert.deepEqual(allowedMentions, { parse: [] });
    assert.ok(!content.includes('**gras**'));
    assert.ok(!/(?<!\\)<@42>/.test(content));
    assert.ok(!/(?<!\\)\[lien\]/.test(content));
  }
});
