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
pnpm test               # node --test des packages qui ont un script `test` (aujourd'hui : imposteur), via turbo
pnpm qa                 # lint + typecheck + test
pnpm --filter @zedboard/<bot> dev | start | deploy
pnpm new-bot <nom>      # copie apps/example-bot → apps/<nom>
pnpm docker:build <bot> [--tag] [--platform linux/amd64] [--push] [--no-ffmpeg]
```

Toujours vérifier avec `pnpm format && pnpm qa` avant de conclure.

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
  speech.ts          startListening / stopListening : réception vocale par membre, décodage Opus
                     (opusscript, 16 kHz mono) → serveur Vosk en WebSocket (une connexion par prise de parole)
  deploy.ts, logger.ts, errors.ts (UserError)
packages/commands/   @zedboard/commands : commandes génériques réutilisables
                     config, ping, join, leave, play, stop (voiceCommands = join/leave/play/stop)
                     config.ts : createConfigCommand(settings) ; réglages 'channel' (menu) ou 'text' (modale)
apps/example-bot/    bot modèle (copié par new-bot). src/commands/index.ts choisit les commandes
apps/soundbox/       sons déposés dans un salon → joués au hasard en vocal (/random, /sounds, ❌)
                     sounds/store.ts (SQLite sounds.sqlite + fichiers), library.ts (import, synchro
                     de l'historique), random-player.ts (session par VoiceConnection, délai exponentiel)
                     listen/ : match.ts (normalisation, mots entiers), listener.ts (déclencheurs → son)
                     /trigger add|remove|list (table triggers de sounds.sqlite), /listen start|stop
apps/imposteur/      jeu d'ambiance : même mot pour tous sauf l'imposteur (/imposteur, boutons, MP, révélation 👁️)
                     controller.ts (relie le moteur à Discord), game/ (règles et état, sans discord.js),
                     words/ (paire de mots avec Claude, @anthropic-ai/sdk), ui/ (messages),
                     testing/ (faux Discord pour les tests). Parties en mémoire, perdues au redémarrage
docs/                doc du jeu imposteur : fonctionnel.md (règles §F), architecture.md, decisions.md (ADR)
                     taches/ (lots, critères d'acceptation, statuts), revues/ (rapports du circuit /tache)
.claude/taches.json  chemins de la doc et commande QA pour les skills /tache, /tache-light, /tache-repartiteur
docker/vosk/         image du serveur Vosk (alphacep/kaldi-vosk-server + vosk-model-small-fr-0.22)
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
- `git mv -k` ignore silencieusement les fichiers non suivis : utiliser `mv`.
- discord.js 14.27 : les modales utilisent `LabelBuilder` + `addLabelComponents`. Les menus de salon natifs ne fonctionnent pas en MP (d'où le `StringSelectMenu` paginé par 25 dans `/config`).
- Sur un `MessageComponentInteraction`, tester `i.componentType` ne rétrécit pas le type : utiliser `i.isStringSelectMenu()`.
- `@discordjs/voice` : `resource.ended` n'est pas fiable pour distinguer une fin normale d'un arrêt. `sound.ts` marque donc explicitement les sons interrompus (WeakSet).
- L'intent privilégié **Message Content** doit être activé sur le portail, sinon le bot ne se connecte pas (`Used disallowed intents`). Il est requis pour le préfixe.
- Le paquet Debian `ffmpeg` fait gonfler l'image à 1 Go : on utilise `mwader/static-ffmpeg` (FFMPEG_VERSION dans le Dockerfile).
- DAVE (chiffrement vocal E2EE, obligatoire côté Discord) : fourni par `@snazzah/davey`, déjà dépendance de `@discordjs/voice`.
  Il déchiffre aussi l'audio reçu (receiver).
- Reconnaissance vocale : le paquet npm `vosk` dépend de `ffi-napi` (cassé sur Node récent) et `vosk-koffi`
  télécharge des binaires au postinstall (bloqué par npm 12 / pnpm). D'où le serveur Vosk dans un conteneur à part.
- Serveur Vosk : le message de fin doit être exactement `{"eof" : 1}` (avec les espaces), sinon il est pris pour de l'audio.
  Ne pas publier son port : le client peut y demander le chargement d'un autre modèle.
- Un bot en sourdine (`selfDeaf`, défaut de `joinVoice`) ne reçoit aucun audio : `startListening` le sort de sourdine,
  et `joinVoice` garde désormais l'état actuel si le bot est déjà connecté.

## Tests

- `node:test` (ADR-004), fichiers `*.test.ts` à côté du code, sans réseau : Discord et Claude sont factices.
  Seul `apps/imposteur` en a (faux Discord : `src/testing/fake-discord.ts`). Pour un autre package, ajouter le script `"test": "node --test"`.
- `core`, `commands` et `soundbox` n'ont pas de tests : ils ont été vérifiés par scripts `node --input-type=module -e` avec des objets factices (fausses interactions, faux messages, fausse connexion vocale qui compte les paquets audio) et des fichiers temporaires dans le scratchpad.

## État actuel (2027-01-01)

- **`imposteur`** : lot L01 codé (`docs/taches/L01-imposteur.md`, qui fait foi pour les statuts), sur la branche `imposteur`
  (pas encore fusionnée dans `main`). **En prod depuis le 2026-12-31** (conteneur `imposteur`, volume `imposteur-data`),
  commandes déployées sur un seul serveur Discord (`DISCORD_GUILD_ID`). Génération des mots testée avec la vraie API Claude.
  Partie complète en vrai sur Discord : pas encore confirmée. Lancement, depuis `~/ZedBot` sur le serveur :
  `docker run -d --name imposteur --restart unless-stopped --env-file apps/imposteur/.env -e DATA_DIR=/data -v imposteur-data:/data zedboard/imposteur`.
  Prompts des mots : ne pas y citer de personnages en exemple, le modèle les recopie même hors du thème.
- Autres bots : tout est vérifié (types, lint, tests factices, image Docker construite et lancée).
- Dépôt git sur GitHub (`git@github.com:Zedcodefr/ZedBot.git`, branche `main`). Commits signés `zdavousse <zdavousse@gmail.com>`,
  **sans ligne `Co-Authored-By: Claude`** (l'historique a été réécrit pour la retirer).
- `soundbox` : **testé avec un vrai token** sur un serveur de test (config en MP, import, /random en vocal,
  /sounds, suppression ❌) : tout fonctionne. `example-bot` n'a toujours pas été lancé avec un vrai token.
- Piège rencontré : `Used disallowed intents` tant que Message Content n'est pas enregistré (Save Changes).
- **Serveur de prod (Debian, x86)** : Node 20 seulement et pas de FFmpeg, donc les bots y tournent en Docker.
  `soundbox` y tourne depuis le 2026-09-30 (conteneur `soundbox`, volume `soundbox-data`, `--restart unless-stopped`,
  donc relancé au boot par Docker) :
  `docker run -d --name soundbox --restart unless-stopped --network zedboard --env-file apps/soundbox/.env -e DATA_DIR=/data -e VOSK_URL=ws://vosk:2700 -v soundbox-data:/data zedboard/soundbox`.
  Depuis le 2026-11-28 : réseau Docker `zedboard` + conteneur `vosk` (`docker run -d --name vosk --restart unless-stopped
  --network zedboard zedboard/vosk`, port non publié) pour /listen.
  `-e DATA_DIR=/data` est obligatoire : le `DATA_DIR=data` du `.env` écraserait sinon celui de l'image (base hors du volume).
  Mise à jour : `docker build --build-arg BOT=soundbox -t zedboard/soundbox .`, puis `docker rm -f soundbox` et relancer.
  Commandes de `soundbox` déployées **globalement** (`docker exec soundbox node src/deploy-commands.ts`), plus sur Zedcode.
- Piège : le lien d'installation du portail n'avait que le scope `applications.commands` (sans `bot`), donc le bot
  n'était pas ajouté au serveur. Il faut `bot` + `applications.commands`.
- **/listen et /trigger (2026-11-28)** : testés avec une fausse connexion (paquets Opus encodés depuis une voix de
  synthèse espeak-ng → vrai serveur Vosk → déclenchement unique malgré les hypothèses partielles), commandes par préfixe
  testées avec de faux messages, image Docker testée (opusscript + Vosk joignable sur le réseau). **Pas encore testé en
  vrai sur Discord** (DAVE en réception, qualité de reconnaissance avec de vraies voix). Déployé en prod le 2026-11-28.

## Idées proposées, pas encore faites

- `compose.yaml` : un service et un volume `/data` par bot, et `new-bot` qui ajoute le service automatiquement.
- Commande générique `/say` (utilisant `sendMessage`).
- Rôle « upload » configurable dans `/config` (aujourd'hui : permission Discord AttachFiles).
- Option URL pour `/play` (attention au SSRF : aujourd'hui, pièce jointe uniquement).
- Une commande locale d'exemple dans `apps/example-bot` (toutes ses commandes viennent de `@zedboard/commands`).
- Tests `node:test` pour `core`, `commands` et `soundbox`.
- `/listen` : grammaire Vosk restreinte aux déclencheurs (`phrase_list`, meilleure détection mais faux positifs),
  autocomplétion du n° de son dans `/trigger add`.
- `soundbox` : supprimer le son quand son message d'origine est supprimé (MessageDelete + Partials.Message),
  réaction ▶️ pour jouer un son précis de la liste.
