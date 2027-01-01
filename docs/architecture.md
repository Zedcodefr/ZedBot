# Architecture : bot `imposteur`

Le socle commun est décrit dans `CLAUDE.md`. Ce document ne couvre que `apps/imposteur`.

## 1. Vue d'ensemble

```
apps/imposteur/src/
  index.ts, env.ts, deploy-commands.ts   comme les autres bots
  controller.ts                          relie le moteur à Discord : création, boutons, MP, révélation, éditions
  commands/imposteur.ts                  /imposteur : définition de la commande, déléguée au contrôleur
  events/                                boutons, réaction et suppression de message, délégués au contrôleur
  game/                                  moteur : règles et état, sans discord.js ni réseau
  words/                                 génération de la paire de mots avec Claude
  ui/                                    construction des messages (texte, boutons), sans effet de bord
  testing/                               faux Discord partagé par les tests
```

Dépendances : `commands` et `events` → `controller` → `game`, `words`, `ui`. `game` ne dépend de rien d'autre que Node.

## 2. Moteur de jeu

- États : `inscription` → `preparation` (génération en cours) → `en-cours` → terminée (retirée du registre).
  Un échec de génération ramène de `preparation` à `inscription`.
- Le passage à `preparation` est synchrone, avant tout `await` : c'est ce qui empêche un double lancement.
- Un registre en mémoire indexe les parties par identifiant, avec une seule partie par salon.
- Le hasard et l'horloge sont injectables pour les tests.
- Une règle non respectée lève `UserError` (de `@zedboard/core`, seule dépendance admise du moteur).

## 3. Génération des mots

- Deux appels successifs : un mot du thème, puis un mot proche de celui-ci. Le second appel liste d'abord les traits du premier mot (`traits`, non utilisé par le bot) : un personnage est rapproché par ce qu'il est, pas par son rôle dans l'œuvre. Un mot invalide est redemandé une fois, sans refaire l'autre.
- SDK officiel `@anthropic-ai/sdk`, `messages.parse` avec un schéma zod (`zodOutputFormat`). Client injectable.
- Lire `stop_reason` avant `parsed_output` ; tout autre résultat que `end_turn` est un échec.
- Les thèmes viennent des joueurs : ils sont transmis comme données dans le message utilisateur, jamais dans le prompt système.
- Délai court (15 s) et peu de relances : le SDK relance déjà, l'attente totale doit rester sous une minute.

## 4. Interactions Discord

- `createBot` ne route que les slash commands. Les boutons passent par un événement `InteractionCreate` propre au bot.
  Une `UserError` y devient une réponse éphémère, toute autre erreur est loggée et affiche « Une erreur est survenue. »
- `customId` des boutons : `imposteur:<action>:<idPartie>`.
- Une interaction doit être acquittée en moins de 3 s : `deferUpdate` avant l'appel à l'IA.
- Intents : `Guilds`, `GuildMessages`, `MessageContent` (préfixe des commandes communes), `GuildMessageReactions`.
  Partials : `Message`, `Reaction`, `User`.
- Les textes venant des joueurs ou de l'IA sont échappés (markdown) et ne déclenchent aucune mention.
- Messages en texte, sans embed : Discord retire les embeds d'un bot qui n'a pas la permission « Intégrer des liens ».
- Un seul message public par partie, édité à chaque étape. Les éditions d'une partie passent par une file : elles restent
  dans l'ordre et une édition en attente est remplacée par la plus récente.
- Échec d'une édition :
  - inscriptions, annulation, expiration : loggé seulement. Les anciens boutons répondent que la partie est terminée ;
  - passage « en cours » ou retour aux inscriptions : partie abandonnée et hôte prévenu, avant tout message privé ;
  - révélation : la solution est publiée dans un nouveau message ;
  - message inconnu (code 10008) : traité comme une suppression, sans rien publier.
- Une erreur de l'API Discord contient le corps de la requête, donc parfois un mot : seuls son code et son statut sont loggés.

## 5. Tests

`node:test`, fichiers `*.test.ts` à côté du code, lancés par `pnpm test`. Discord et Claude sont remplacés par des objets factices :
aucun test n'appelle le réseau. `pnpm qa` enchaîne lint, types et tests.
