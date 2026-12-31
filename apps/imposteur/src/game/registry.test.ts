import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { UserError } from '@zedboard/core';
import {
  GameRegistry,
  type GameTimeout,
  HISTORY_SIZE,
  LOBBY_TIMEOUT_MS,
  REVEAL_TIMEOUT_MS,
  type WordPair,
} from './registry.ts';

const PAIR: WordPair = ['plage', 'piscine'];
const generate = async () => PAIR;

/** Horloge factice : `advance` déclenche les minuteries arrivées à échéance. */
function fakeClock() {
  let now = 0;
  const timers = new Set<{ at: number; callback: () => void }>();
  return {
    timers,
    schedule(delayMs: number, callback: () => void) {
      const timer = { at: now + delayMs, callback };
      timers.add(timer);
      return () => void timers.delete(timer);
    },
    advance(ms: number) {
      now += ms;
      for (const timer of [...timers]) {
        if (timer.at <= now && timers.delete(timer)) timer.callback();
      }
    },
  };
}

/** Générateur pseudo-aléatoire à graine fixe (mulberry32), pour des tirages reproductibles. */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

function setup() {
  const clock = fakeClock();
  const timeouts: GameTimeout[] = [];
  const registry = new GameRegistry({ random: seededRandom(1), schedule: clock.schedule });
  /** Partie ouverte avec `players` inscrits : hote, j1, j2… */
  const open = (players = 3, channelId = 'salon', guildId = 'serveur') => {
    const { id } = registry.create({
      guildId,
      channelId,
      hostId: 'hote',
      themes: ['films', 'plats'],
      onTimeout: (timeout) => timeouts.push(timeout),
    });
    for (let i = 1; i < players; i++) registry.join(id, `j${i}`);
    return id;
  };
  return { clock, timeouts, registry, open };
}

/** Vérifie que le salon est libre en y ouvrant une partie, aussitôt retirée. */
function assertChannelFree({ registry, open }: ReturnType<typeof setup>) {
  registry.discard(open());
}

test('§F2.4 §F6.4 délais de 15 minutes et de 2 heures', () => {
  assert.equal(LOBBY_TIMEOUT_MS, 900_000);
  assert.equal(REVEAL_TIMEOUT_MS, 7_200_000);
});

test("§F1.4 une seule partie par salon, à l'inscription comme en cours", async () => {
  const { registry, open } = setup();
  const id = open();
  assert.throws(() => open(), UserError);
  open(3, 'autre salon');
  await registry.launch(id, 'hote', generate);
  assert.throws(() => open(), UserError);
});

test("§F1.5 l'hôte est inscrit d'office", () => {
  const { registry, open } = setup();
  const game = registry.attachMessage(open(1), 'message');
  assert.equal(game.hostId, 'hote');
  assert.deepEqual(game.players, ['hote']);
});

test('§F2.2 il faut au moins 3 joueurs pour lancer', async () => {
  const { registry, open } = setup();
  const id = open(2);
  await assert.rejects(registry.launch(id, 'hote', generate), UserError);
  registry.join(id, 'j2');
  assert.equal((await registry.launch(id, 'hote', generate)).state, 'en-cours');
});

test('§F2.2 20 joueurs au maximum, sans double inscription', () => {
  const { registry, open } = setup();
  const id = open(19);
  assert.throws(() => registry.join(id, 'j1'), UserError);
  assert.equal(registry.join(id, 'j19').players.length, 20);
  assert.throws(() => registry.join(id, 'j20'), UserError);
});

test("§F2.3 seul l'hôte lance ou annule, et il ne peut pas quitter", async () => {
  const context = setup();
  const { registry, open } = context;
  const id = open();
  await assert.rejects(registry.launch(id, 'j1', generate), UserError);
  assert.throws(() => registry.cancel(id, 'j1'), UserError);
  assert.throws(() => registry.leave(id, 'hote'), UserError);
  assert.throws(() => registry.leave(id, 'inconnu'), UserError);
  assert.deepEqual(registry.leave(id, 'j1').players, ['hote', 'j2']);
  assert.equal(registry.cancel(id, 'hote').state, 'terminee');
  assertChannelFree(context);
});

test('§F2.4 une partie non lancée expire au bout de 15 minutes et libère le salon', () => {
  const context = setup();
  const { clock, timeouts, registry, open } = context;
  const id = open();
  clock.advance(LOBBY_TIMEOUT_MS - 1);
  assert.equal(timeouts.length, 0);
  clock.advance(1);
  assert.equal(timeouts.length, 1);
  assert.ok(timeouts[0]?.type === 'expiree');
  assert.equal(timeouts[0].game.id, id);
  assert.throws(() => registry.join(id, 'j3'), UserError);
  assertChannelFree(context);
});

test("§F2.4 pas d'expiration pendant la préparation, délai complet après un échec", async () => {
  const { clock, timeouts, registry, open } = setup();
  const id = open();
  const generation = Promise.withResolvers<WordPair>();
  clock.advance(LOBBY_TIMEOUT_MS - 1);
  const launch = registry.launch(id, 'hote', () => generation.promise);
  clock.advance(LOBBY_TIMEOUT_MS);
  assert.equal(timeouts.length, 0);
  generation.reject(new Error('panne'));
  await assert.rejects(launch, /panne/);
  clock.advance(LOBBY_TIMEOUT_MS - 1);
  assert.equal(timeouts.length, 0);
  clock.advance(1);
  assert.equal(timeouts.length, 1);
});

test('§F2.5 deux lancements simultanés : un seul succès, une seule génération', async () => {
  const { registry, open } = setup();
  const id = open();
  let calls = 0;
  const count = async () => {
    calls++;
    return PAIR;
  };
  const results = await Promise.allSettled([
    registry.launch(id, 'hote', count),
    registry.launch(id, 'hote', count),
  ]);
  assert.deepEqual(
    results.map(({ status }) => status),
    ['fulfilled', 'rejected'],
  );
  assert.ok(results[1]?.status === 'rejected' && results[1].reason instanceof UserError);
  assert.equal(calls, 1);
});

test('§F2.5 inscriptions fermées pendant la préparation et en cours', async () => {
  const { registry, open } = setup();
  const id = open();
  const assertClosed = () => {
    assert.throws(() => registry.join(id, 'j3'), UserError);
    assert.throws(() => registry.leave(id, 'j1'), UserError);
    assert.throws(() => registry.cancel(id, 'hote'), UserError);
  };
  const launch = registry.launch(id, 'hote', generate);
  assertClosed();
  assert.deepEqual((await launch).players, ['hote', 'j1', 'j2']);
  assertClosed();
});

test('§F3.3 les 50 dernières paires du serveur sont à éviter', async () => {
  const { registry, open } = setup();
  const play = async (pair: WordPair, guildId = 'serveur') => {
    let avoided: string[] = [];
    const id = open(3, 'salon', guildId);
    await registry.launch(id, 'hote', async (_theme, avoid) => {
      avoided = avoid;
      return pair;
    });
    registry.discard(id);
    return avoided;
  };
  assert.deepEqual(await play(['a0', 'b0']), []);
  for (let i = 1; i < HISTORY_SIZE; i++) await play([`a${i}`, `b${i}`]);
  const full = await play(['a50', 'b50']);
  assert.equal(full.length, 100);
  assert.ok(full.includes('a0'));
  const next = await play(['a51', 'b51']);
  assert.equal(next.length, 100);
  assert.ok(!next.includes('a0') && !next.includes('b0') && next.includes('b50'));
  assert.deepEqual(await play(['x', 'y'], 'autre serveur'), []);
});

test('§F3.4 après un échec de génération, la partie est rouverte et relançable', async () => {
  const { registry, open } = setup();
  const id = open();
  const failure = new UserError('Génération impossible.');
  await assert.rejects(
    registry.launch(id, 'hote', async () => {
      throw failure;
    }),
    (error) => error === failure,
  );
  assert.equal(registry.join(id, 'j3').state, 'inscription');
  const game = await registry.launch(id, 'hote', generate);
  assert.equal(game.state, 'en-cours');
  assert.equal(game.players.length, 4);
});

test('§F3.5 §F4.1 §F5.1 tirages sur 1 000 parties', async () => {
  const { registry, open } = setup();
  const players = ['hote', 'j1', 'j2', 'j3', 'j4'];
  const impostors = new Set<string>();
  const impostorWords = new Set<string>();
  const themes = new Set<string | undefined>();
  const firsts = new Set<string | undefined>();
  let impostorFirst = 0;
  for (let i = 0; i < 1000; i++) {
    const id = open(players.length);
    const game = await registry.launch(id, 'hote', generate);
    const words = new Map(players.map((player) => [player, registry.wordOf(id, player)]));
    const solution = registry.reveal(id, 'j1');
    assert.ok(solution);

    const different = players.filter((player) => words.get(player) !== solution.commonWord);
    assert.deepEqual(different, [solution.impostorId], 'exactement un imposteur');
    assert.equal(words.get(solution.impostorId), solution.impostorWord);
    assert.deepEqual([solution.commonWord, solution.impostorWord].sort(), [...PAIR].sort());
    assert.deepEqual([...game.order].sort(), [...players].sort(), 'chacun passe une fois');
    assert.equal(solution.theme, game.theme);

    impostors.add(solution.impostorId);
    impostorWords.add(solution.impostorWord);
    themes.add(game.theme);
    firsts.add(game.order[0]);
    if (game.order[0] === solution.impostorId) impostorFirst++;
  }
  assert.equal(impostors.size, players.length);
  assert.equal(impostorWords.size, 2);
  assert.deepEqual([...themes].sort(), ['films', 'plats']);
  assert.equal(firsts.size, players.length);
  // L'ordre de passage ne doit pas trahir l'imposteur : environ 1 fois sur 5
  assert.ok(impostorFirst > 100 && impostorFirst < 300, `${impostorFirst} fois premier`);
});

test('§F6.3 une seule révélation, qui libère le salon', async () => {
  const context = setup();
  const { registry, open } = context;
  const id = open();
  assert.equal(registry.reveal(id, 'hote'), undefined, 'partie non lancée');
  await registry.launch(id, 'hote', generate);
  assert.equal(registry.reveal(id, 'inconnu'), undefined, 'ne joue pas');
  assert.ok(registry.reveal(id, 'j1'));
  assert.equal(registry.reveal(id, 'j2'), undefined, 'déjà révélée');
  assertChannelFree(context);
});

test('§F6.4 révélation automatique 2 heures après le lancement', async () => {
  const context = setup();
  const { clock, timeouts, registry, open } = context;
  const id = open();
  await registry.launch(id, 'hote', generate);
  const word = registry.wordOf(id, 'j1');
  clock.advance(REVEAL_TIMEOUT_MS - 1);
  assert.equal(timeouts.length, 0);
  clock.advance(1);
  assert.equal(timeouts.length, 1);
  assert.ok(timeouts[0]?.type === 'revelee');
  const { solution } = timeouts[0];
  assert.equal(word, solution.impostorId === 'j1' ? solution.impostorWord : solution.commonWord);
  assert.equal(registry.reveal(id, 'j1'), undefined);
  assertChannelFree(context);
});

test('les minuteries sont annulées à la fin de la partie', async () => {
  const { clock, timeouts, registry, open } = setup();
  registry.cancel(open(), 'hote');
  assert.equal(clock.timers.size, 0, 'annulation');
  registry.discard(open());
  assert.equal(clock.timers.size, 0, 'retrait');
  const id = open();
  await registry.launch(id, 'hote', generate);
  assert.equal(clock.timers.size, 1, 'une seule minuterie en cours de partie');
  registry.reveal(id, 'hote');
  assert.equal(clock.timers.size, 0, 'révélation');
  clock.advance(REVEAL_TIMEOUT_MS);
  assert.equal(timeouts.length, 0);
});

test("les minuteries réelles n'empêchent pas le processus de s'arrêter", () => {
  const script = `
    import { GameRegistry } from ${JSON.stringify(join(import.meta.dirname, 'registry.ts'))};
    const registry = new GameRegistry();
    const create = (channelId) => registry.create({
      guildId: 'g', channelId, hostId: 'h', themes: ['films'], onTimeout() {},
    });
    create('inscription');
    const { id } = create('en-cours');
    registry.join(id, 'a');
    registry.join(id, 'b');
    await registry.launch(id, 'h', async () => ['x', 'y']);
    console.log('fini');`;
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', script],
    { encoding: 'utf8', timeout: 20_000 },
  );
  assert.equal(status, 0, stderr);
  assert.match(stdout, /fini/);
});

test('partie retirée pendant la génération : elle ne revient pas', async () => {
  for (const succeeds of [true, false]) {
    const context = setup();
    const { clock, registry, open } = context;
    const id = open();
    const generation = Promise.withResolvers<WordPair>();
    const launch = registry.launch(id, 'hote', () => generation.promise);
    registry.discard(id);
    if (succeeds) generation.resolve(PAIR);
    else generation.reject(new Error('panne'));
    await assert.rejects(launch, UserError);
    assert.equal(clock.timers.size, 0);
    assert.throws(() => registry.wordOf(id, 'hote'), UserError);
    assertChannelFree(context);
  }
  setup().registry.discard('inconnue');
});

test('une partie se retrouve par son message, jusqu’à sa fin', async () => {
  const { registry, open } = setup();
  const id = open();
  registry.attachMessage(id, 'message');
  assert.equal(registry.findByMessage('message')?.id, id);
  assert.equal(registry.findByMessage('autre'), undefined);
  await registry.launch(id, 'hote', generate);
  assert.equal(registry.findByMessage('message')?.id, id);
  registry.reveal(id, 'hote');
  assert.equal(registry.findByMessage('message'), undefined);
  assert.throws(() => registry.attachMessage(id, 'message'), UserError);
});

test('deux registres neufs ne donnent pas le même identifiant (§F7.1)', () => {
  assert.notEqual(setup().open(), setup().open());
});

test("les vues ne contiennent ni les mots ni l'imposteur, et wordOf refuse un non-joueur", async () => {
  const { registry, open } = setup();
  const id = open();
  assert.throws(() => registry.wordOf(id, 'hote'), UserError, 'mots pas encore distribués');
  const game = await registry.launch(id, 'hote', generate);
  assert.deepEqual(Object.keys(game).sort(), [
    'channelId',
    'guildId',
    'hostId',
    'id',
    'messageId',
    'order',
    'players',
    'state',
    'theme',
    'themes',
  ]);
  assert.doesNotMatch(JSON.stringify(game), /plage|piscine/);
  assert.throws(() => registry.wordOf(id, 'inconnu'), UserError);
});
