# ZedBoard

@AGENTS.md

Monorepo pnpm pour héberger **plusieurs bots Discord** qui partagent un même socle. Le `README.md` est la doc utilisateur complète (installation portail Discord, API, Docker). Ce fichier liste ce qu'il faut savoir pour continuer le développement.

## Environnement (macOS, Apple Silicon)

- Dans le shell des outils, nvm et Homebrew ne sont **pas** chargés par défaut. Préfixer les commandes :
  `export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; eval "$(/opt/homebrew/bin/brew shellenv)";`
- Node 26 (via nvm), pnpm 12 (installé globalement avec npm dans le Node de nvm), Homebrew, FFmpeg 9 (brew), Docker Desktop.
- nvm a été installé à la main, sans git (git n'existait pas encore). `~/.nvm` n'est donc pas un clone git.
- npm 12 bloque les scripts d'installation par défaut. Pour un paquet global qui en a besoin : `npm install -g --allow-scripts=<pkg> <pkg>`.

## Commandes

```sh
pnpm install
pnpm typecheck          # tsc (TypeScript 7) sur tous les packages, via turbo
pnpm lint               # biome check
pnpm format             # biome check --write : À LANCER après chaque modif
pnpm --filter @zedboard/<bot> dev | start | deploy
pnpm new-bot <nom>      # copie apps/example-bot → apps/<nom>
pnpm docker:build <bot> [--tag] [--platform linux/amd64] [--push] [--no-ffmpeg]
```

Toujours vérifier avec `pnpm format && pnpm lint && pnpm typecheck` avant de conclure.

## Architecture

```
packages/core/       @zedboard/core : socle (tout ce qui est générique)
  bot.ts             createBot : Client, dispatch slash + préfixe, restriction au salon du bot,
                     gestion d'erreurs (UserError), arrêt propre (SIGINT/SIGTERM)
  command.ts         defineCommand : execute (slash), executeMessage (préfixe), aliases, anyChannel
  event.ts           defineEvent (reçoit ctx en 1er argument)
  guild-config.ts    config par serveur en SQLite (node:sqlite) : botChannelId, prefix (défaut §)
  env.ts             loadEnv(schema zod) + baseEnvSchema (DISCORD_TOKEN, DISCORD_CLIENT_ID,
                     DISCORD_GUILD_ID, LOG_LEVEL, DATA_DIR)
  message.ts         sendMessage / sendMessageToChannel (découpage 2000 car., mentions sûres)
  attachment.ts      downloadAttachment / saveAttachment / downloadUserAttachment (perm AttachFiles)
  voice.ts           joinVoice / joinMemberVoice / leaveVoice / getBotVoiceConnection
  sound.ts           playSound / stopSound (FFmpeg → Ogg Opus, sans encodeur Opus natif)
  deploy.ts, logger.ts, errors.ts (UserError)
packages/commands/   @zedboard/commands : commandes génériques réutilisables
                     config, ping, join, leave, play, stop (voiceCommands = join/leave/play/stop)
                     config.ts : createConfigCommand(settings) ; réglages 'channel' (menu) ou 'text' (modale)
apps/example-bot/    bot modèle (copié par new-bot). src/commands/index.ts choisit les commandes
apps/soundbox/       sons déposés dans un salon → joués au hasard en vocal (/random, /sounds, ❌)
                     sounds/store.ts (SQLite sounds.sqlite + fichiers), library.ts (import, synchro
                     de l'historique), random-player.ts (session par VoiceConnection, délai exponentiel)
scripts/             new-bot.ts, docker-build.ts
Dockerfile           image commune paramétrée par --build-arg BOT=<nom>
```

- **Un bot = un dossier `apps/<nom>`**, un processus, un `.env`, une base `data/bot.sqlite`.
- **Principe :** le code générique va dans `core` (fonctions) ou `commands` (commandes). Un bot ne contient que ce qui lui est propre.
- **Pattern des méthodes :** une fonction générique, plus une variante « depuis la commande » qui s'appuie dessus (ex. `joinVoice` → `joinMemberVoice`, `downloadAttachment` → `downloadUserAttachment`).
- Les connexions vocales sont groupées par `client.user.id`, pour que plusieurs bots puissent cohabiter dans un processus.
- `ctx` (BotContext) : `{ name, client, logger, commands, config }`, passé aux commandes et aux événements.

## Conventions

- **Langue :** tout ce que voit l'utilisateur (messages Discord, logs, erreurs) et les commentaires sont **en français**.
- **Pas de build :** Node 26 exécute le TypeScript directement (type stripping). Conséquences :
  - imports relatifs **avec l'extension `.ts`** ;
  - `erasableSyntaxOnly` : **pas d'enum, de namespace ni de paramètres de constructeur `private x`** ;
  - les packages internes exportent `./src/index.ts` directement.
- **Versions** centralisées dans le `catalog:` de `pnpm-workspace.yaml`. Dans les `package.json` : `"dep": "catalog:"`, et `"workspace:*"` pour les packages internes.
- **Erreurs :** lever `UserError` pour un message destiné à l'utilisateur (affiché tel quel). Toute autre erreur est loggée, et l'utilisateur voit « Une erreur est survenue ».
- Un nouvel export de `core` doit être ajouté dans `packages/core/src/index.ts`.
- **Commande par préfixe :** les permissions slash (`setDefaultMemberPermissions`) ne s'appliquent pas. Les vérifier dans `executeMessage` (voir `config.ts`).
- Après modification de la définition d'une commande (nom, options, description), il faut relancer `deploy`.
- Mettre à jour le `README.md` à chaque nouvelle fonctionnalité, et vérifier que ses exemples de code passent `tsc` (fichier temporaire dans `apps/example-bot/src/_tmp/`, puis le supprimer).

## Pièges déjà rencontrés

- **Node refuse le TypeScript dans `node_modules`** : ne pas utiliser `pnpm deploy` (il y copierait les packages internes). Le Dockerfile garde donc la structure du monorepo et installe avec `--filter @zedboard/<bot>...`.
- **Biome reformate le code** : relire le fichier avant de faire des remplacements par texte exact.
- `git mv -k` ignore silencieusement les fichiers non suivis (le repo n'a encore aucun commit) : utiliser `mv`.
- discord.js 14.27 : les modales utilisent `LabelBuilder` + `addLabelComponents`. Les menus de salon natifs ne fonctionnent pas en MP (d'où le `StringSelectMenu` paginé par 25 dans `/config`).
- Sur un `MessageComponentInteraction`, tester `i.componentType` ne rétrécit pas le type : utiliser `i.isStringSelectMenu()`.
- `@discordjs/voice` : `resource.ended` n'est pas fiable pour distinguer une fin normale d'un arrêt. `sound.ts` marque donc explicitement les sons interrompus (WeakSet).
- L'intent privilégié **Message Content** doit être activé sur le portail, sinon le bot ne se connecte pas (`Used disallowed intents`). Il est requis pour le préfixe.
- Le paquet Debian `ffmpeg` fait gonfler l'image à 1 Go : on utilise `mwader/static-ffmpeg` (FFMPEG_VERSION dans le Dockerfile).
- DAVE (chiffrement vocal E2EE, obligatoire côté Discord) : fourni par `@snazzah/davey`, déjà dépendance de `@discordjs/voice`.

## Tests

Pas de framework de test. Les vérifications ont été faites par scripts `node --input-type=module -e` avec des objets factices (fausses interactions, faux messages, fausse connexion vocale qui compte les paquets audio) et des fichiers temporaires dans le scratchpad. Un framework (vitest ou `node:test`) reste à mettre en place.

## État actuel (2026-09-28)

- Tout est vérifié (types, lint, tests factices, image Docker construite et lancée).
- Le dépôt git est initialisé, **sans aucun commit**.
- `soundbox` : **testé avec un vrai token** sur un serveur de test (config en MP, import, /random en vocal,
  /sounds, suppression ❌) : tout fonctionne. `example-bot` n'a toujours pas été lancé avec un vrai token.
- Piège rencontré : `Used disallowed intents` tant que Message Content n'est pas enregistré (Save Changes).

## Idées proposées, pas encore faites

- `compose.yaml` : un service et un volume `/data` par bot, et `new-bot` qui ajoute le service automatiquement.
- Commande générique `/say` (utilisant `sendMessage`).
- Rôle « upload » configurable dans `/config` (aujourd'hui : permission Discord AttachFiles).
- Option URL pour `/play` (attention au SSRF : aujourd'hui, pièce jointe uniquement).
- Une commande locale d'exemple dans `apps/example-bot` (toutes ses commandes viennent de `@zedboard/commands`).
- Framework de tests, et premier commit.
- `soundbox` : supprimer le son quand son message d'origine est supprimé (MessageDelete + Partials.Message),
  réaction ▶️ pour jouer un son précis de la liste.
