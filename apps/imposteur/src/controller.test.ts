import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MessageFlags } from 'discord.js';
import { REVEAL_TIMEOUT_MS, type WordPair } from './game/index.ts';
import {
  apiError,
  CHANNEL,
  deferred,
  fakeDiscord,
  generationFailure,
  PAIR,
  type Payload,
  type Sent,
  settle,
} from './testing/fake-discord.ts';

const UNKNOWN_MESSAGE = 10008;
const DM_REFUSED = 50007;
const FORBIDDEN = 50013;

const labels = (payload: Payload) =>
  (payload.components ?? []).flatMap((row) => row.components.map((button) => button.label));
const hasWord = (text: string) => PAIR.some((word) => text.includes(word));
const publicOf = (sent: Sent[]) => sent.filter(({ kind }) => kind !== 'dm');
const wordsIn = (sent: Sent[]) =>
  new Map(sent.filter(({ kind }) => kind === 'dm').map((dm) => [dm.target, dm.payload.content]));
/** Hasard scénarisé : thème, mot de l'imposteur, imposteur, puis ordre de passage. */
const scripted = (...values: number[]) => {
  let i = 0;
  return () => values[i++] ?? 0;
};
const assertEphemeral = (replies: Payload[], pattern: RegExp) => {
  assert.equal(replies.length, 1);
  assert.match(replies[0]?.content ?? '', pattern);
  assert.equal(replies[0]?.flags, MessageFlags.Ephemeral);
};
/** Le salon accepte une nouvelle partie. */
const assertFree = async (discord: ReturnType<typeof fakeDiscord>) => {
  const before = discord.state.messageCount;
  assert.deepEqual(await discord.command('autre'), []);
  assert.equal(discord.state.messageCount, before + 1);
};

test('partie complète à 3 joueurs, de la commande à la révélation', async (t) => {
  const discord = fakeDiscord(t, { random: scripted(0, 0, 0.5) }); // imposteur : j1, avec « plage »
  await discord.command('hote', 'plats, *films*');
  assert.match(discord.display.content, /Hôte :\*\* <@hote>/);
  assert.match(discord.display.content, /plats, \\\*films\\\*/);
  assert.deepEqual(labels(discord.display), ['Rejoindre', 'Quitter', 'Lancer', 'Annuler']);

  for (const id of ['j1', 'j2', 'j3']) discord.click(id, discord.button('Rejoindre'));
  await settle();
  discord.click('j3', discord.button('Quitter'));
  await settle();
  assert.match(discord.display.content, /Joueurs \(3\/20\) :\*\* <@hote>, <@j1>, <@j2>$/m);

  const replies = discord.click('hote', discord.button('Lancer'));
  await settle();
  assert.deepEqual(replies, []);
  assert.match(discord.display.content, /Thème :\*\* plats/);
  for (const id of ['hote', 'j1', 'j2']) {
    assert.match(discord.display.content, new RegExp(`^\\d\\. <@${id}>$`, 'm'));
  }
  assert.match(discord.display.content, /2 tours/);
  assert.match(discord.display.content, /retire-la puis remets-la/);
  assert.deepEqual(labels(discord.display), ['Voir mon mot']);
  assert.deepEqual(
    discord.sent.filter(({ kind }) => kind === 'react').map(({ payload }) => payload.content),
    ['👁️'],
  );
  const words = wordsIn(discord.sent);
  assert.deepEqual([...words.keys()], ['hote', 'j1', 'j2']);
  assert.match(words.get('j1') ?? '', /plage/);
  assert.match(words.get('j2') ?? '', /piscine/);

  discord.react('j2');
  await settle();
  assert.match(discord.display.content, /imposteur :\*\* <@j1>/);
  assert.match(discord.display.content, /Son mot :\*\* plage/);
  assert.match(discord.display.content, /mot des autres :\*\* piscine/);
  assert.match(discord.display.content, /Thème :\*\* plats/);
  assert.deepEqual(discord.display.components, []);
  await assertFree(discord);
});

test('messages secrets identiques au mot près, en MP comme avec le bouton', async (t) => {
  const discord = fakeDiscord(t, { random: scripted(0, 0, 0.5) });
  await discord.start();
  const neutral = (content = '') => content.replace(/plage|piscine/, 'MOT');
  const words = wordsIn(discord.sent);
  assert.notEqual(words.get('j1'), words.get('j2'));
  assert.equal(new Set([...words.values()].map(neutral)).size, 1);

  const impostor = discord.click('j1', discord.button('Voir mon mot'));
  const other = discord.click('j2', discord.button('Voir mon mot'));
  await settle();
  assertEphemeral(impostor, /plage/);
  assertEphemeral(other, /piscine/);
  assert.equal(impostor[0]?.content, words.get('j1'));
  assert.equal(neutral(impostor[0]?.content), neutral(other[0]?.content));
});

test('rien de public ni de loggé ne révèle les mots ou l’imposteur', async (t) => {
  const play = async (impostor: number) => {
    const discord = fakeDiscord(t, { random: scripted(0, 0, impostor) });
    // Les erreurs Discord contiennent la requête, donc le mot
    discord.state.hook = ({ kind, payload }) => {
      if (kind === 'dm') throw apiError(DM_REFUSED, payload);
    };
    await discord.start();
    discord.click('j1', discord.button('Voir mon mot'), 'message-1', {
      reply: async (payload: unknown) => {
        throw apiError(FORBIDDEN, payload);
      },
    });
    await settle();
    const text = JSON.stringify([publicOf(discord.sent), discord.logs]);
    assert.equal(hasWord(text), false);
    assert.match(text, /50007/); // l'erreur a bien été loggée
    assert.match(text, /50013/);
    // Seuls l'identifiant de partie et l'heure changent d'une partie à l'autre
    return text
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'ID')
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'HEURE');
  };
  const [host, second, third] = [await play(0), await play(0.5), await play(0.9)];
  assert.equal(host, second);
  assert.equal(second, third);
});

test('un MP refusé n’arrête pas la partie et le joueur est cité', async (t) => {
  const discord = fakeDiscord(t);
  discord.state.hook = ({ kind, target }) => {
    if (kind === 'dm' && target === 'j1') throw apiError(DM_REFUSED);
  };
  await discord.start();
  assert.match(discord.display.content, /refusé : <@j1>\. Utilisez le bouton/);
  assert.deepEqual([...wordsIn(discord.sent).keys()], ['hote', 'j2']);
  const replies = discord.click('j1', discord.button('Voir mon mot'));
  await settle();
  assertEphemeral(replies, /Ton mot/);
});

test('« Voir mon mot » refuse une personne qui ne joue pas', async (t) => {
  const discord = fakeDiscord(t);
  await discord.start();
  const replies = discord.click('intrus', discord.button('Voir mon mot'));
  await settle();
  assertEphemeral(replies, /Tu ne joues pas/);
});

test('double clic sur Lancer : une seule génération et une seule distribution', async (t) => {
  const words = deferred<WordPair>();
  let calls = 0;
  const discord = fakeDiscord(t, {
    generate: () => {
      calls++;
      return words.promise;
    },
  });
  await discord.open();
  const [launch, join] = [discord.button('Lancer'), discord.button('Rejoindre')];
  const first = discord.click('hote', launch);
  const second = discord.click('hote', launch);
  await settle();
  assert.match(discord.display.content, /préparation/);
  assert.deepEqual(labels(discord.display), []);
  const late = discord.click('j3', join);
  words.resolve(PAIR);
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(first, []);
  assertEphemeral(second, /déjà lancée/);
  assertEphemeral(late, /déjà lancée/);
  assert.equal(discord.sent.filter(({ kind }) => kind === 'dm').length, 3);
});

test('Lancer et Annuler sont réservés à l’hôte, à partir de 3 joueurs', async (t) => {
  const discord = fakeDiscord(t);
  await discord.command('hote');
  const tooFew = discord.click('hote', discord.button('Lancer'));
  const launch = discord.click('j1', discord.button('Lancer'));
  const cancel = discord.click('j1', discord.button('Annuler'));
  const leave = discord.click('hote', discord.button('Quitter'));
  await settle();
  assertEphemeral(tooFew, /au moins 3/);
  assertEphemeral(launch, /Seul l'hôte/);
  assertEphemeral(cancel, /Seul l'hôte/);
  assertEphemeral(leave, /ne peut pas quitter/);

  discord.click('hote', discord.button('Annuler'));
  await settle();
  assert.match(discord.display.content, /annulée/);
  assert.deepEqual(discord.display.components, []);
  await assertFree(discord);
});

test('réactions ignorées : non-joueur, bot, autre emoji, ou avant le lancement', async (t) => {
  const discord = fakeDiscord(t);
  await discord.open();
  discord.react('j1');
  await settle();
  assert.match(discord.display.content, /inscriptions/);
  discord.click('hote', discord.button('Lancer'));
  await settle();
  const count = discord.sent.length;
  discord.react('intrus');
  discord.react('j1', { bot: true });
  discord.react('j1', { emoji: '👍' });
  discord.react('j1', { messageId: 'autre' });
  await settle();
  assert.equal(discord.sent.length, count);
  discord.react('j1', { emoji: '👁' }); // sans sélecteur de variante
  await settle();
  assert.match(discord.display.content, /révélation/);
});

test('deux réactions simultanées : une seule révélation', async (t) => {
  const discord = fakeDiscord(t);
  await discord.start();
  const count = discord.sent.length;
  discord.react('j1');
  discord.react('j2');
  await settle();
  assert.equal(discord.sent.length, count + 1);
});

test('réaction pendant l’envoi des MP : la révélation n’est pas écrasée', async (t) => {
  const discord = fakeDiscord(t);
  const gate = deferred();
  discord.state.hook = async ({ kind }) => {
    if (kind !== 'dm') return;
    await gate.promise;
    throw apiError(DM_REFUSED);
  };
  await discord.start();
  discord.react('j1');
  await settle();
  gate.resolve();
  await settle();
  assert.match(discord.display.content, /révélation/);
});

test('réaction pendant l’affichage du jeu : révélation, sans MP ni lancement suspendu', async (t) => {
  const discord = fakeDiscord(t);
  const gate = deferred();
  discord.state.hook = async ({ kind }) => {
    if (kind === 'edit') await gate.promise;
  };
  await discord.command('hote');
  for (const id of ['j1', 'j2']) discord.click(id, discord.button('Rejoindre'));
  await settle();
  // L'édition « inscriptions » est en vol : « préparation » puis « en cours » seront remplacées
  const replies = discord.click('hote', discord.button('Lancer'));
  await settle();
  discord.react('j1');
  gate.resolve();
  await settle();
  assert.match(discord.display.content, /révélation/);
  assert.equal(discord.sent.filter(({ kind }) => kind === 'dm').length, 0);
  assert.deepEqual(replies, []);
  await assertFree(discord);
});

test('bouton d’une partie inconnue : réponse claire', async (t) => {
  const discord = fakeDiscord(t);
  for (const action of ['rejoindre', 'quitter', 'lancer', 'annuler', 'mot']) {
    const replies = discord.click('j1', `imposteur:${action}:inconnue`);
    await settle();
    assertEphemeral(replies, /Cette partie est terminée/);
  }
  const other = discord.click('j1', 'config:close');
  await settle();
  assert.deepEqual(other, []);
});

for (const [name, ids] of [
  ['seul', ['message-1']],
  ['en masse', ['autre', 'message-1']],
] as const) {
  test(`message supprimé ${name} : partie abandonnée, rien de révélé`, async (t) => {
    const discord = fakeDiscord(t);
    await discord.start();
    const count = discord.sent.length;
    discord.remove(...ids);
    discord.react('j1');
    await settle();
    assert.equal(discord.sent.length, count);
    assert.equal(discord.timers.size, 0);
    await assertFree(discord);
  });
}

test('message supprimé pendant les inscriptions : salon libre', async (t) => {
  const discord = fakeDiscord(t);
  await discord.open();
  discord.remove('message-1');
  await assertFree(discord);
});

for (const outcome of ['réussie', 'échouée'] as const) {
  test(`message supprimé pendant une génération ${outcome} : aucun mot envoyé`, async (t) => {
    const words = deferred<WordPair>();
    const discord = fakeDiscord(t, { generate: () => words.promise });
    const replies = await discord.start();
    discord.remove('message-1');
    const count = discord.sent.length;
    await assertFree(discord);
    if (outcome === 'réussie') words.resolve(PAIR);
    else words.reject(generationFailure());
    await settle();
    assertEphemeral(replies, /abandonnée/);
    assert.equal(discord.sent.length, count + 1); // la nouvelle partie seulement
  });
}

test('message supprimé pendant son envoi : salon libre', async (t) => {
  const discord = fakeDiscord(t);
  discord.state.hook = ({ kind, target }) => {
    if (kind === 'send' && target === 'message-1') discord.remove(target);
  };
  const [reply] = await discord.command('hote');
  assert.match(reply?.content ?? '', /abandonnée/);
  await assertFree(discord);
});

test('clic avant la fin de l’envoi du message : pris en compte', async (t) => {
  const discord = fakeDiscord(t);
  const gate = deferred();
  let join = '';
  discord.state.hook = async ({ kind, payload }) => {
    if (kind !== 'send') return;
    join = payload.components?.[0]?.components[0]?.custom_id ?? '';
    await gate.promise;
  };
  await discord.command('hote');
  discord.click('j1', join);
  await settle();
  assert.match(discord.display.content, /<@hote>, <@j1>/);
  gate.resolve();
  await settle();
  assert.ok(discord.registry.findByMessage('message-1'));
});

test('salon où le bot ne peut pas écrire : partie non créée', async (t) => {
  const discord = fakeDiscord(t);
  discord.state.canWrite = false;
  const [denied] = await discord.command('hote');
  assert.match(denied?.content ?? '', /permission d'écrire/);
  assert.equal(discord.timers.size, 0);
  discord.state.canWrite = true;
  discord.state.hook = () => {
    throw apiError(FORBIDDEN);
  };
  const [failed] = await discord.command('hote');
  assert.match(failed?.content ?? '', /n'est pas créée/);
  discord.state.hook = () => {};
  await assertFree(discord);
});

test('commande refusée : hors serveur, thèmes invalides, partie déjà ouverte', async (t) => {
  const discord = fakeDiscord(t);
  const outside = await discord.command('hote', 'plats', CHANNEL, { inCachedGuild: () => false });
  assertEphemeral(outside, /que sur un serveur/);
  assertEphemeral(await discord.command('hote', ' , '), /au moins un thème/);
  await discord.command('hote');
  const [busy] = await discord.command('autre');
  assert.match(busy?.content ?? '', /déjà une partie/);
  await discord.command('autre', 'plats', 'salon-2');
  assert.equal(discord.state.messageCount, 2);
});

test('la commande respecte le salon du bot', async (t) => {
  const discord = fakeDiscord(t);
  await discord.command('hote', 'plats', 'salon-bot');
  discord.bot.config.update('serveur', { botChannelId: 'salon-bot' });
  assertEphemeral(await discord.command('hote'), /<#salon-bot>/);
  assert.equal(discord.state.messageCount, 1);
});

test('réaction impossible à poser : la partie continue et invite à l’ajouter', async (t) => {
  const discord = fakeDiscord(t);
  discord.state.hook = ({ kind }) => {
    if (kind === 'react') throw apiError(FORBIDDEN);
  };
  await discord.start();
  assert.match(discord.display.content, /ajoute lui-même la réaction 👁️/);
  assert.deepEqual(labels(discord.display), ['Voir mon mot']);
  discord.react('j1');
  await settle();
  assert.match(discord.display.content, /révélation/);
});

test('génération en échec : retour aux inscriptions, puis relance', async (t) => {
  let calls = 0;
  const discord = fakeDiscord(t, {
    generate: async () => {
      if (++calls === 1) throw generationFailure();
      return PAIR;
    },
  });
  await discord.start();
  assert.match(discord.display.content, /Claude ne répond pas/);
  assert.equal(labels(discord.display).length, 4);
  discord.click('hote', discord.button('Lancer'));
  await settle();
  assert.match(discord.display.content, /à vous de jouer/);
});

test('expirations : inscriptions fermées à 15 minutes, révélation à 2 heures', async (t) => {
  const discord = fakeDiscord(t);
  await discord.command('hote');
  await discord.expire();
  assert.match(discord.display.content, /expirée/);
  assert.deepEqual(discord.display.components, []);

  await discord.command('hote');
  for (const id of ['j1', 'j2']) discord.click(id, discord.button('Rejoindre'), 'message-2');
  await settle();
  discord.click('hote', discord.button('Lancer'), 'message-2');
  await settle();
  assert.deepEqual(
    [...discord.timers].map(({ delayMs }) => delayMs),
    [REVEAL_TIMEOUT_MS],
  );
  await discord.expire();
  assert.match(discord.display.content, /révélation/);
  await assertFree(discord);
});

test('acquittement refusé : la partie ne change pas', async (t) => {
  const discord = fakeDiscord(t);
  await discord.open();
  discord.click('hote', discord.button('Lancer'), 'message-1', {
    deferUpdate: async () => {
      throw apiError(10062);
    },
  });
  await settle();
  assert.equal(discord.registry.findByMessage('message-1')?.state, 'inscription');
});

test('affichage du jeu impossible : abandon avant tout MP, l’hôte est prévenu', async (t) => {
  const discord = fakeDiscord(t);
  await discord.open();
  discord.state.hook = ({ kind, payload }) => {
    if (kind === 'edit' && payload.content.includes('à vous de jouer')) throw apiError(FORBIDDEN);
  };
  const replies = discord.click('hote', discord.button('Lancer'));
  await settle();
  assertEphemeral(replies, /abandonnée/);
  assert.equal(discord.sent.filter(({ kind }) => kind === 'dm').length, 0);
  await assertFree(discord);
});

test('échec tardif de l’affichage « préparation » : la partie continue', async (t) => {
  const discord = fakeDiscord(t);
  await discord.open();
  const gate = deferred();
  discord.state.hook = async ({ payload }) => {
    if (!payload.content.includes('préparation')) return;
    await gate.promise;
    throw apiError(FORBIDDEN);
  };
  const replies = discord.click('hote', discord.button('Lancer'));
  await settle();
  gate.resolve();
  await settle();
  assert.deepEqual(replies, []);
  assert.match(discord.display.content, /à vous de jouer/);
  assert.equal(discord.sent.filter(({ kind }) => kind === 'dm').length, 3);
});

test('retour aux inscriptions impossible à afficher : salon libéré', async (t) => {
  const discord = fakeDiscord(t, {
    generate: async () => {
      throw generationFailure();
    },
  });
  await discord.open();
  discord.state.hook = ({ kind }) => {
    if (kind === 'edit') throw apiError(FORBIDDEN);
  };
  const replies = discord.click('hote', discord.button('Lancer'));
  await settle();
  assertEphemeral(replies, /abandonnée/);
  await assertFree(discord);
});

test('édition de la solution impossible : nouveau message, sauf si l’original est supprimé', async (t) => {
  for (const [code, published] of [
    [FORBIDDEN, true],
    [UNKNOWN_MESSAGE, false],
  ] as const) {
    const discord = fakeDiscord(t);
    await discord.start();
    discord.state.hook = ({ kind, payload }) => {
      if (kind === 'edit') throw apiError(code, payload);
    };
    discord.react('j1');
    await settle();
    assert.equal(discord.display.content.includes('révélation'), published);
    assert.equal(hasWord(discord.logs.join()), false);
    await assertFree(discord);
  }
});

test('message introuvable lors d’une inscription : salon libéré', async (t) => {
  const discord = fakeDiscord(t);
  await discord.command('hote');
  discord.state.hook = ({ kind }) => {
    if (kind === 'edit') throw apiError(UNKNOWN_MESSAGE);
  };
  discord.click('j1', discord.button('Rejoindre'));
  await settle();
  await assertFree(discord);
});

test('éditions en rafale : l’affichage final est le plus récent', async (t) => {
  const discord = fakeDiscord(t);
  await discord.command('hote');
  const join = discord.button('Rejoindre');
  const gate = deferred();
  let edits = 0;
  discord.state.hook = async ({ kind }) => {
    if (kind === 'edit' && ++edits === 1) await gate.promise;
  };
  discord.click('j1', join);
  await settle(); // première édition en vol, plus lente que les clics suivants
  for (let i = 2; i <= 10; i++) discord.click(`j${i}`, join);
  await settle();
  gate.resolve();
  await settle();
  assert.match(discord.display.content, /11\/20/);
  assert.match(discord.display.content, /<@j10>/);
  assert.equal(edits, 2);
});
