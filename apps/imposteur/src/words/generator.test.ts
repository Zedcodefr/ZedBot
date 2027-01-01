import assert from 'node:assert/strict';
import { test } from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { type Logger, UserError } from '@zedboard/core';
import { createWordGenerator } from './index.ts';

const API_KEY = 'cle-secrete';

type Reply = () => Response | Promise<Response>;

function message(text: string, stopReason = 'end_turn'): Reply {
  // Réflexion active : la réponse commence par un bloc `thinking`
  const content: object[] = [{ type: 'thinking', thinking: '', signature: 'signature' }];
  if (text) content.push({ type: 'text', text });
  return () =>
    Response.json({
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      model: 'claude-haiku-5-5',
      content,
      stop_reason: stopReason,
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    });
}

const word = (mot: string) => message(JSON.stringify({ traits: ['trait'], mot }));

/** Vrai client du SDK sur un réseau factice : chaque appel consomme une réponse, la dernière se répète. */
function setup(...replies: Reply[]) {
  const requests: Record<string, unknown>[] = [];
  const logs: string[] = [];
  const log = (...args: unknown[]) => void logs.push(args.map(String).join(' '));
  const logger: Logger = { debug: log, info: log, warn: log, error: log };
  const client = new Anthropic({
    apiKey: API_KEY,
    logLevel: 'off',
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      const reply = replies[Math.min(requests.length, replies.length) - 1];
      assert.ok(reply);
      return reply();
    },
  });
  return { generate: createWordGenerator({ client, logger }), requests, logs };
}

/** Vérifie que l'échec est une `UserError` et que les logs ne citent ni la clé ni les mots. */
async function assertFails(
  { generate, logs }: ReturnType<typeof setup>,
  userMessage: RegExp,
  logged: RegExp,
) {
  await assert.rejects(generate('vacances', ['montagne']), (error) => {
    assert.ok(error instanceof UserError);
    assert.match(error.message, userMessage);
    return true;
  });
  assert.match(logs.join('\n'), logged);
  assert.doesNotMatch(logs.join('\n'), /cle-secrete|plage|piscine|montagne/i);
}

test('renvoie les deux mots, sans espaces autour', async () => {
  const { generate, requests, logs } = setup(word(' plage '), word(' piscine '));
  assert.deepEqual(await generate('vacances', []), ['plage', 'piscine']);
  assert.equal(requests.length, 2);
  assert.deepEqual(logs, []);
});

test('deux appels au bon modèle, sans paramètre refusé, et les données hors du prompt système', async () => {
  const { generate, requests } = setup(word('premier-témoin'), word('piscine'));
  await generate('thème-témoin', ['mot-témoin']);

  const inputs = requests.map((body) => {
    assert.equal(body.model, 'claude-haiku-5-5');
    assert.equal((body.output_config as { effort: string }).effort, 'low');
    for (const name of ['temperature', 'top_p', 'top_k', 'fallbacks', 'thinking']) {
      assert.ok(!(name in body), name);
    }
    assert.doesNotMatch(JSON.stringify(body.system), /témoin/);
    const [userMessage, ...others] = body.messages as { role: string; content: string }[];
    assert.equal(others.length, 0);
    assert.equal(userMessage?.role, 'user');
    return JSON.parse(userMessage.content);
  });
  // Le second appel reçoit le premier mot, pour s'en rapprocher
  assert.deepEqual(inputs, [
    { theme: 'thème-témoin', motsAEviter: ['mot-témoin'] },
    { theme: 'thème-témoin', mot: 'premier-témoin', motsAEviter: ['mot-témoin'] },
  ]);
  assert.notEqual(requests[0]?.system, requests[1]?.system);
});

test('refus du modèle', async () => {
  const context = setup(message('', 'refusal'));
  await assertFails(context, /refusé/, /refus/);
  assert.equal(context.requests.length, 1);

  const second = setup(word('plage'), message('', 'refusal'));
  await assertFails(second, /refusé/, /refus/);
  assert.equal(second.requests.length, 2);
});

test('réponse coupée au milieu du JSON', async () => {
  await assertFails(setup(message('{"mot":"pla', 'max_tokens')), /inutilisable/, /AnthropicError/);
});

test('réponse coupée pendant la réflexion, ou après un JSON complet', async () => {
  await assertFails(setup(message('', 'max_tokens')), /inutilisable/, /max_tokens/);
  await assertFails(setup(message('{"mot":"plage"}', 'max_tokens')), /inutilisable/, /max_tokens/);
});

test('erreur réseau : une seule relance du SDK', async () => {
  const context = setup(() => {
    const cause = Object.assign(new Error(`connexion refusée ${API_KEY}`), {
      code: 'ECONNREFUSED',
    });
    throw new TypeError('fetch failed', { cause });
  });
  await assertFails(context, /ne répond pas/, /APIConnectionError.*ECONNREFUSED/);
  assert.equal(context.requests.length, 2);
});

test('clé invalide', async () => {
  const context = setup(() =>
    Response.json(
      { type: 'error', error: { type: 'authentication_error', message: `invalide : ${API_KEY}` } },
      { status: 401 },
    ),
  );
  await assertFails(context, /clé/, /statut 401, authentication_error/);
});

test("l'attente totale est bornée, même si l'API demande d'attendre longtemps", async (t) => {
  const original = AbortSignal.timeout;
  const timeout = t.mock.method(AbortSignal, 'timeout', () => original.call(AbortSignal, 20));
  const context = setup(
    () => new Response('{}', { status: 529, headers: { 'retry-after': '3600' } }),
  );
  // AbortSignal.timeout ne retient pas le processus : cette minuterie le garde actif
  const keepAlive = setTimeout(() => {}, 5_000);
  await assertFails(context, /ne répond pas/, /APIUserAbortError/);
  clearTimeout(keepAlive);
  assert.equal(timeout.mock.callCount(), 1);
  assert.ok(Number(timeout.mock.calls[0]?.arguments[0]) < 60_000);
});

test('redemande une fois un mot invalide, sans redemander le premier', async () => {
  const { generate, requests } = setup(word(' '), word('plage'), word('plage'), word('piscine'));
  assert.deepEqual(await generate('vacances', []), ['plage', 'piscine']);
  assert.equal(requests.length, 4);
});

test('échoue après deux réponses invalides pour le même mot', async () => {
  const first = setup(word(' '), word('p'.repeat(51)), word('a'));
  await assertFails(first, /mots valables/, /Mot 1 invalide \(demande 2\/2\)/);
  assert.equal(first.requests.length, 2);

  const second = setup(word('plage'), word('plage'), word('p'.repeat(51)), word('a'));
  await assertFails(second, /mots valables/, /Mot 2 invalide \(demande 2\/2\)/);
  assert.equal(second.requests.length, 3);
});

test('« Été » et « ete » comptent comme identiques', async () => {
  const { generate, requests } = setup(word('Été'), word('ete'), word('hiver'));
  assert.deepEqual(await generate('saisons', []), ['Été', 'hiver']);
  assert.equal(requests.length, 3);
});

test('accepte un mot de 50 caractères', async () => {
  const long = 'p'.repeat(50);
  const { generate } = setup(word('plage'), word(long));
  assert.deepEqual(await generate('vacances', []), ['plage', long]);
});
