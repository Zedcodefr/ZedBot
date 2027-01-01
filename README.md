# ZedBoard

Monorepo pour héberger plusieurs bots Discord qui partagent un même socle.

- **Node 26**, qui exécute TypeScript directement : pas d'étape de build
- **pnpm workspaces** + **Turborepo** pour orchestrer les bots
- **discord.js 14**, **zod** (validation de l'env), **Biome** (lint + format)

## Structure

```
apps/                 un dossier par bot
  example-bot/        bot modèle (copié par `pnpm new-bot`)
  soundbox/           sons déposés par les membres, joués au hasard en vocal
                      ou quand un mot-clé est prononcé (voir plus bas)
  imposteur/          jeu d'ambiance : un mot secret par joueur, un seul différent (voir plus bas)
packages/
  core/               @zedboard/core : createBot, defineCommand, defineEvent,
                      deployCommands, loadEnv, logger, config des serveurs,
                      messages, fichiers, vocal, reconnaissance vocale
  commands/           @zedboard/commands : commandes génériques (/config, /ping, /join, /leave, /play, /stop)
scripts/new-bot.ts    création d'un nouveau bot
scripts/docker-build.ts  build de l'image Docker d'un bot
Dockerfile            image commune, paramétrée par le nom du bot
docker/vosk/          serveur de reconnaissance vocale (Vosk), pour /listen de soundbox
```

Chaque bot a son propre `.env`, ses commandes et ses événements, et tourne dans son propre processus.
Les versions des dépendances communes sont centralisées dans `pnpm-workspace.yaml` (`catalog:`).

## Installation d'un bot

Les étapes ci-dessous utilisent `example-bot`. Pour un autre bot, remplace ce nom par le sien (voir `pnpm new-bot`).

### 1. Prérequis

- Node 26 (`nvm use` lit le `.nvmrc`) et pnpm
- FFmpeg, pour jouer des sons (`brew install ffmpeg` sur macOS). Il est déjà inclus dans l'image Docker
- Les dépendances du monorepo :

```sh
pnpm install
```

### 2. Créer l'application sur Discord

Chaque bot correspond à une application distincte sur le [portail développeur Discord](https://discord.com/developers/applications).

1. **New Application** : donne un nom au bot, accepte les conditions, puis valide.
2. Onglet **General Information** : copie l'**Application ID**. C'est `DISCORD_CLIENT_ID`.
3. Onglet **Bot** :
   - clique sur **Reset Token** et copie le token. C'est `DISCORD_TOKEN`. Discord ne l'affiche qu'une fois : garde-le secret et ne le commite jamais.
   - dans **Privileged Gateway Intents**, active **Message Content Intent** : il est nécessaire pour les commandes par préfixe (`§ping`). Sans lui, le bot refuse de se connecter (`Used disallowed intents`). Active **Server Members Intent** seulement si un bot a besoin de la liste des membres, et ajoute l'intent correspondant dans son `createBot({ intents })`. Au-delà de 100 serveurs, Discord demande une vérification du bot pour utiliser ces intents.
   - désactive **Public Bot** si tu es la seule personne à devoir pouvoir l'inviter.

### 3. Inviter le bot sur un serveur

1. Onglet **Installation** : dans **Installation Contexts**, garde **Guild Install**.
2. Dans **Default Install Settings** (Guild Install) :
   - **Scopes** : `bot` et `applications.commands`
   - **Permissions** : celles dont le bot a besoin, par exemple `Send Messages` et `View Channels`
3. Ouvre le **Install Link** proposé, choisis ton serveur et autorise.

Tu dois avoir la permission **Gérer le serveur** sur ce serveur. L'onglet **OAuth2 → URL Generator** permet aussi de générer ce lien, avec les mêmes scopes.

### 4. Configurer le `.env`

```sh
cp apps/example-bot/.env.example apps/example-bot/.env
```

| Variable | Valeur |
|---|---|
| `DISCORD_TOKEN` | token copié à l'étape 2 (onglet Bot) |
| `DISCORD_CLIENT_ID` | Application ID (onglet General Information) |
| `DISCORD_GUILD_ID` | optionnel : ID de ton serveur de test (voir ci-dessous) |
| `LOG_LEVEL` | `debug`, `info`, `warn` ou `error` |
| `DATA_DIR` | dossier de la base de données du bot, relatif au dossier du bot (par défaut `data`) |

Pour récupérer l'ID d'un serveur : dans Discord, active **Paramètres utilisateur → Avancés → Mode développeur**. Fais ensuite un clic droit sur le serveur, puis **Copier l'identifiant du serveur**.

Le `.env` est ignoré par git. Chaque bot a le sien.

### 5. Déployer les slash commands

```sh
pnpm --filter @zedboard/example-bot deploy
```

- **Avec `DISCORD_GUILD_ID`** : les commandes n'apparaissent que sur ce serveur, et immédiatement. C'est l'option idéale pendant le développement.
- **Sans `DISCORD_GUILD_ID`** : le déploiement est global, sur tous les serveurs où le bot est installé. La propagation peut prendre jusqu'à une heure.

Relance `deploy` à chaque ajout, suppression ou modification de la définition d'une commande (nom, description, options). Ce n'est pas nécessaire quand seul le code de `execute` change. Chaque déploiement remplace l'ensemble des commandes existantes sur la cible.

> Si tu passes du déploiement serveur au déploiement global, les commandes du serveur de test restent en place : elles apparaîtront en double. Pour les retirer, lance une fois `pnpm --filter @zedboard/example-bot deploy --clear` avec `DISCORD_GUILD_ID` encore défini, puis retire cette variable.

### 6. Lancer le bot

```sh
pnpm --filter @zedboard/example-bot dev     # développement : redémarre à chaque modification
pnpm --filter @zedboard/example-bot start   # production
```

Le log `Connecté en tant que <nom>#0000` confirme la connexion. Tape ensuite `/ping` sur le serveur.

### Dépannage

| Symptôme | Cause probable |
|---|---|
| `Variables d’environnement invalides` | `.env` absent ou incomplet dans le dossier du bot |
| `TokenInvalid` | token erroné ou régénéré depuis : refais **Reset Token** |
| `Used disallowed intents` | un intent privilégié est demandé dans le code mais pas activé dans l'onglet Bot |
| La commande n'apparaît pas | `deploy` pas lancé, déploiement global encore en propagation, ou scope `applications.commands` manquant à l'invitation |
| `Missing Access` au deploy | le bot n'est pas sur le serveur `DISCORD_GUILD_ID`, ou l'ID est faux |

## Commandes

| Commande | Rôle |
|---|---|
| `pnpm dev` | lance tous les bots en mode watch |
| `pnpm start` | lance tous les bots |
| `pnpm deploy` | déploie les slash commands de tous les bots |
| `pnpm typecheck` | vérifie les types de tout le monorepo |
| `pnpm lint` / `pnpm format` | Biome |
| `pnpm test` | lance les tests (`node --test`) des bots qui en ont |
| `pnpm qa` | lint, types et tests, à lancer avant de conclure |
| `pnpm new-bot <nom>` | crée `apps/<nom>` à partir du bot modèle |
| `pnpm docker:build <nom>` | construit l'image Docker d'un bot (voir [Docker](#docker)) |

Pour cibler un seul bot : `pnpm --filter @zedboard/<nom> <script>`.

## Docker

Un seul `Dockerfile` à la racine sert pour tous les bots : le nom du bot est passé en argument de build.

```sh
pnpm docker:build example-bot                            # → zedboard/example-bot:latest
pnpm docker:build example-bot --tag registre/bot:1.2.0   # nom d'image personnalisé
pnpm docker:build example-bot --platform linux/amd64     # pour un serveur x86 depuis un Mac Apple Silicon
pnpm docker:build example-bot --tag registre/bot:1.2.0 --push
pnpm docker:build example-bot --no-ffmpeg                # sans FFmpeg, pour un bot qui ne joue pas de son
```

L'image contient le bot, les packages internes dont il dépend, ses dépendances de production uniquement, et un FFmpeg statique pour `playSound` (environ 590 Mo, ou 420 Mo avec `--no-ffmpeg`). Elle tourne avec un utilisateur non-root. Les autres bots et les outils de dev (TypeScript, Turbo, Biome) n'y sont pas.

Lancement :

```sh
# Déployer les slash commands
docker run --rm --env-file apps/example-bot/.env zedboard/example-bot node src/deploy-commands.ts

# Lancer le bot
docker run -d --name example-bot --restart unless-stopped \
  --env-file apps/example-bot/.env \
  -v example-bot-data:/data \
  zedboard/example-bot
```

- **Variables d'environnement :** elles ne sont pas copiées dans l'image (le `.env` est exclu). Passe-les au lancement avec `--env-file` ou `-e`.
- **Données :** la base SQLite est dans `/data` (`DATA_DIR=/data` dans l'image). Monte un volume dessus, sinon la configuration des serveurs est perdue à chaque recréation du conteneur.
- **Arrêt :** `docker stop` envoie SIGTERM, et le bot se déconnecte proprement (salons vocaux, base de données).
- **Pourquoi pas `pnpm deploy` :** les packages internes sont en TypeScript, et Node refuse d'exécuter du TypeScript placé dans `node_modules`. L'image garde donc la structure du monorepo (`/app/packages/...`) et n'installe que ce dont le bot a besoin.

## Ajouter une commande

Chaque bot liste ses commandes dans `apps/<bot>/src/commands/index.ts`. Ce fichier mélange les commandes partagées et celles propres au bot :

```ts
import { ping, voiceCommands } from '@zedboard/commands';
import maCommande from './ma-commande.ts';

export const commands = [ping, ...voiceCommands, maCommande];
```

- **Commande propre à un bot** : crée `apps/<bot>/src/commands/ma-commande.ts` avec `defineCommand({ ... })`, puis ajoute-la au tableau.
- **Commande réutilisable par plusieurs bots** : crée-la dans `packages/commands/src/` et exporte-la depuis `packages/commands/src/index.ts`. Chaque bot qui en veut l'importe depuis `@zedboard/commands`.

Lance ensuite `deploy` pour chaque bot concerné.

### Slash command et préfixe

Une commande peut être lancée de deux façons : en slash command (`/ping`) avec `execute`, et avec le préfixe du serveur (`§ping`) avec `executeMessage`. Sans `executeMessage`, elle n'existe qu'en slash.

```ts
export default defineCommand({
  data: new SlashCommandBuilder().setName('ping').setDescription('Répond pong'),
  aliases: ['p'], // §p fonctionne aussi
  async execute(interaction) {
    await interaction.reply('Pong !');
  },
  async executeMessage(message, args) {
    // args : les mots après le nom, ex. §ping a b → ['a', 'b']
    await message.reply('Pong !');
  },
});
```

- Le nom et les alias ne tiennent pas compte des majuscules. Les messages d'autres bots sont ignorés.
- Une `UserError` levée dans `executeMessage` est envoyée en réponse au message.
- Les permissions de slash command (`setDefaultMemberPermissions`) ne s'appliquent pas au préfixe : vérifie-les dans `executeMessage` (voir `/config`).
- Le préfixe nécessite les intents `GuildMessages` et `MessageContent`. S'ils manquent, un avertissement s'affiche au démarrage.

Même principe pour les événements (`defineEvent`, dossier `src/events/`).

## Configuration d'un serveur

Chaque bot a sa propre base SQLite (`<DATA_DIR>/bot.sqlite`, ignorée par git), qui stocke la configuration de chaque serveur. Elle utilise `node:sqlite`, intégré à Node : aucune dépendance.

### `/config` : salon du bot et préfixe

1. Sur le serveur, une personne ayant la permission **Gérer le serveur** lance `/config` (ou `§config`). La slash command est masquée pour les autres membres, et la version préfixe vérifie la permission.
2. Le bot lui envoie un **message privé** avec la config actuelle et un menu qui reste ouvert :
   - **menu des salons** (paginé par 24 : les salons textuels où le bot peut écrire et qu'elle peut voir) : choisit le salon des commandes. Le bot y poste une confirmation. La première option, **Tous les salons**, retire la restriction ;
   - **Changer : Préfixe** : ouvre une fenêtre de saisie (1 à 5 caractères, sans espace, ne commençant pas par `/`). Le préfixe par défaut est `§` ;
   - **Terminer** : ferme le menu et affiche le résumé.
3. Chaque changement est enregistré immédiatement.

Ensuite, toute commande (slash ou préfixe) lancée hors du salon du bot est refusée, avec un message qui indique le bon salon. Les exceptions :
- les fils du salon du bot sont acceptés ;
- `/config` fonctionne partout, pour pouvoir changer de salon ;
- si le salon configuré est supprimé, la restriction est ignorée, pour ne pas bloquer toutes les commandes.

Le menu expire après 5 minutes d'inactivité. Relancer `/config` remplace la session en cours. Les droits de la personne sont revérifiés à chaque action. Si elle a désactivé les MP du serveur, le bot le lui indique. En MP, les commandes par préfixe utilisent toujours `§`.

### Ajouter des réglages à `/config`

Un bot peut ajouter ses propres réglages au menu, avec `createConfigCommand` :

- **réglage salon** (`kind: 'channel'`) : un menu déroulant de plus, dont la valeur est stockée dans une clé de `GuildConfig` ;
- **réglage texte** (`kind: 'text'`) : un bouton qui ouvre une fenêtre de saisie. `set` valide la saisie (lever une `UserError` pour la refuser), l'enregistre et renvoie la confirmation.

```ts
import { createConfigCommand, defaultConfigSettings, type TextSetting } from '@zedboard/commands';
import { UserError } from '@zedboard/core';

declare module '@zedboard/core' {
  interface GuildConfig {
    welcomeChannelId?: string;
    greeting?: string;
  }
}

const greeting: TextSetting = {
  kind: 'text',
  id: 'greeting',
  label: 'Message de bienvenue',
  hint: '100 caractères au plus',
  maxLength: 100,
  get: (guild, ctx) => ctx.config.get(guild.id).greeting ?? 'Bienvenue !',
  set(value, guild, ctx) {
    if (value.includes('@everyone')) throw new UserError('Pas de @everyone.');
    ctx.config.update(guild.id, { greeting: value });
    return `Message de bienvenue : ${value}`;
  },
};

export const config = createConfigCommand([
  ...defaultConfigSettings, // salon des commandes et préfixe
  { kind: 'channel', key: 'welcomeChannelId', label: 'Salon de bienvenue', noneLabel: 'aucun' },
  greeting,
]);
```

Un message Discord a 5 lignes de composants au plus : chaque réglage salon en prend une, les boutons se partagent le reste (5 par ligne). `createConfigCommand` lève une erreur au démarrage s'il y a trop de réglages. `onChange` (réglage salon) est appelé après chaque changement, par exemple pour poster un message dans le nouveau salon.

### Dans le code

- **Exempter une commande :** `defineCommand({ anyChannel: true, ... })` l'autorise hors du salon du bot.
- **Lire le préfixe :** `ctx.config.getPrefix(guildId)` renvoie le préfixe du serveur, ou `DEFAULT_PREFIX` (`§`).
- **Lire ou modifier la config :** `ctx.config.get(guildId)` et `ctx.config.update(guildId, { ... })`, dans une commande ou un événement.
- **Ajouter ses propres clés :** un bot peut les déclarer ainsi :

```ts
declare module '@zedboard/core' {
  interface GuildConfig {
    welcomeChannelId?: string;
  }
}
```

## Fichiers

Fonctions pour récupérer un fichier envoyé par un utilisateur :

| Fonction | Rôle |
|---|---|
| `downloadAttachment(attachment, options?)` | télécharge une pièce jointe en mémoire (`{ name, contentType, size, data: Buffer }`) |
| `saveAttachment(attachment, dossier, options?)` | télécharge et enregistre sur disque, renvoie le chemin du fichier |
| `downloadUserAttachment(interaction, option, options?)` | télécharge le fichier passé dans une option de commande, si l'utilisateur a le droit d'envoyer des fichiers dans le salon (utilise `downloadAttachment`) |

Options :

| Option | Rôle | Défaut |
|---|---|---|
| `maxBytes` | taille maximale, vérifiée avant et pendant le téléchargement | 25 Mo |
| `contentTypes` | types MIME acceptés ; `'image/'` accepte toute la famille | tous |
| `extensions` | extensions acceptées, sans le point | toutes |
| `timeoutMs` | délai maximal du téléchargement | 30 000 |
| `permission` | permission exigée (`downloadUserAttachment` uniquement) | `AttachFiles` |

```ts
export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('import')
    .setDescription('Importe une image')
    .addAttachmentOption((o) => o.setName('fichier').setDescription('Image').setRequired(true)),
  async execute(interaction) {
    await interaction.deferReply();
    const file = await downloadUserAttachment(interaction, 'fichier', {
      contentTypes: ['image/'],
      maxBytes: 8 * 1024 * 1024,
    });
    await interaction.editReply(`${file.name} reçu (${file.size} octets).`);
  },
});
```

Un fichier refusé (droits, taille, type, extension) lève une `UserError` : l'utilisateur voit la raison. `saveAttachment` nettoie le nom du fichier et le préfixe par l'ID de la pièce jointe, pour éviter les collisions et les chemins malveillants.

## Messages

`@zedboard/core` fournit une méthode générique pour envoyer un message, depuis une commande comme depuis un événement :

| Fonction | Rôle |
|---|---|
| `sendMessage(target, message)` | envoie dans un salon (texte, fil, vocal, MP) ou en privé à un `User`/`GuildMember` |
| `sendMessageToChannel(client, channelId, message)` | idem, à partir de l'ID d'un salon |
| `splitMessage(text, max?)` | découpe un texte en morceaux de 2000 caractères au plus |

`message` est soit un texte, soit un objet `MessageCreateOptions` de discord.js (embeds, fichiers, composants…). Les deux fonctions d'envoi renvoient la liste des messages envoyés.

```ts
if (interaction.channel?.isSendable()) await sendMessage(interaction.channel, 'Bonjour !');
await sendMessage(member, { content: 'Bienvenue', embeds: [embed] });
await sendMessageToChannel(client, '123456789012345678', longTexte);
```

- **Découpage automatique :** un texte de plus de 2000 caractères est envoyé en plusieurs messages, coupés de préférence sur un saut de ligne. Les embeds, fichiers et composants sont joints au dernier message.
- **Mentions sûres par défaut :** seuls les utilisateurs mentionnés sont notifiés, jamais `@everyone`, `@here` ni un rôle. Pour autoriser plus, passe `allowedMentions` dans l'objet.
- **Permissions vérifiées :** si le bot ne peut pas écrire dans le salon, ou si le salon n'existe pas, une `UserError` est levée avec un message clair.

## Vocal

`@zedboard/core` fournit des fonctions pour gérer la connexion d'un bot aux salons vocaux :

| Fonction | Rôle |
|---|---|
| `joinVoice(channel, options?)` | connecte le bot à un salon vocal donné et attend que la connexion soit prête. Réutilise la connexion existante, ou déplace le bot s'il est dans un autre salon du serveur |
| `joinMemberVoice(interaction, options?)` | connecte le bot au salon vocal de l'utilisateur qui a déclenché la commande (utilise `joinVoice`) |
| `leaveVoice(guild)` | déconnecte le bot du salon vocal de ce serveur |
| `getBotVoiceConnection(guild)` | connexion vocale actuelle du bot sur ce serveur, s'il en a une |
| `playSound(connection, source, options?)` | joue un son dans le salon. Se résout à la fin de la lecture avec `'finished'`, ou `'stopped'` si le son a été interrompu |
| `stopSound(connection)` | arrête le son en cours |

Options : `selfDeaf` (par défaut `true`), `selfMute` (par défaut `false`), `timeoutMs` (par défaut 15 000). Si le bot est déjà connecté, `selfDeaf` et `selfMute` gardent par défaut leur état actuel : un `/play` pendant une écoute ne remet pas le bot en sourdine.

- `joinMemberVoice` nécessite l'intent `GatewayIntentBits.GuildVoiceStates` dans `createBot({ intents })`. Ce n'est pas un intent privilégié : rien à activer sur le portail.
- Le bot a besoin des permissions **Voir le salon** et **Se connecter** sur le salon vocal.
- Les erreurs prévues (utilisateur hors vocal, permission manquante…) sont levées en `UserError` : leur message est affiché tel quel à l'utilisateur. Tu peux lever toi-même des `UserError` dans tes commandes.
- Appelle `interaction.deferReply()` avant de te connecter : la connexion peut dépasser les 3 secondes dont une commande dispose pour répondre.

### Jouer un son

```ts
const connection = await joinMemberVoice(interaction);
await playSound(connection, 'sons/bienvenue.mp3');             // fichier local
await playSound(connection, 'https://exemple.com/son.ogg');    // URL
const file = await downloadUserAttachment(interaction, 'fichier', { contentTypes: ['audio/'] });
await playSound(connection, file.data, { volume: 0.5 });       // Buffer (fichier envoyé par un utilisateur)
```

- **Formats :** tous ceux que lit FFmpeg (mp3, wav, ogg, flac, m4a, aac, vidéos dont seule la piste audio est gardée…). FFmpeg les convertit directement en Opus, le format de Discord, donc aucun encodeur Opus natif n'est nécessaire.
- **Source :** un chemin de fichier, une URL http(s), un `Buffer` ou un flux `Readable`.
- **Options :** `volume` (de 0 à 2, 1 par défaut) et `ffmpegPath` (par défaut `$FFMPEG_PATH`, sinon `ffmpeg` dans le PATH).
- **Un son à la fois par serveur :** un nouveau `playSound` remplace le son en cours, et la promesse du précédent se résout avec `'stopped'`. Quitter le salon arrête aussi le son.
- **Erreurs :** un fichier illisible, une URL invalide ou un FFmpeg absent rejettent la promesse avec un message explicite.
- **Sécurité :** FFmpeg ne peut lire que le protocole attendu (`file` pour un chemin, `http(s)` pour une URL). Évite de passer un chemin ou une URL saisis par un utilisateur : pour une URL, le bot irait chercher n'importe quelle adresse, y compris sur ton réseau local. Préfère télécharger le fichier (`downloadUserAttachment`) et passer le `Buffer`.

### Écouter et transcrire

```ts
const connection = await joinMemberVoice(interaction);
startListening(connection, {
  voskUrl: 'ws://vosk:2700',
  onSpeech({ userId, text, final }) {
    // final = false : hypothèse en cours (arrive en continu) ; true : phrase terminée
    if (final) console.log(`${userId} : ${text}`);
  },
  onError: (error) => console.warn(error.message),
  ignoreUser: (userId) => interaction.client.users.cache.get(userId)?.bot ?? false,
});
stopListening(connection); // ou isListening(connection)
```

- **Moteur :** un serveur [Vosk](https://alphacephei.com/vosk/) (voir [`docker/vosk`](#reconnaissance-vocale-vosk)). La reconnaissance est faite sur ta machine : aucun son ne part chez un tiers.
- **Chaîne :** Discord envoie un flux Opus par personne qui parle ; il est décodé en PCM 16 kHz mono par `opusscript` (JavaScript/wasm, pas de module natif), puis envoyé à Vosk par WebSocket, une connexion par prise de parole. Les paroles simultanées ne se mélangent pas.
- **Texte :** en minuscules et sans ponctuation. Les hypothèses (`final: false`) se complètent au fil de la phrase : un même mot y apparaît plusieurs fois.
- **Sourdine :** le bot sort de sourdine pendant l'écoute (sinon Discord ne lui envoie rien), puis y retourne. L'écoute s'arrête quand le bot quitte le salon.
- **Options :** `silenceMs` (silence qui termine une prise de parole, 800 ms par défaut). `onError` est appelé au plus une fois par minute (serveur Vosk injoignable…).

### Commandes

`@zedboard/commands` fournit `/join`, `/leave`, `/play` et `/stop`, regroupées dans l'export `voiceCommands` :
- `/play fichier:<pièce jointe>` (ou `§play` avec un fichier joint au message) : rejoint ton salon vocal et joue le fichier. Les fichiers audio et vidéo sont acceptés, jusqu'à 25 Mo ;
- `/stop` : arrête le son en cours.

## Bot `soundbox` : sons aléatoires et déclencheurs vocaux

`apps/soundbox` récupère les sons déposés par les membres dans un salon, puis les joue au hasard dans un salon vocal.

1. **Configuration** (`/config`, en MP) : choisir le **Salon des sons**, et l'**Intervalle moyen** entre deux sons (`30s`, `5m`, `2m30s`, `1h30`… ; un nombre seul compte en minutes ; de 10 s à 24 h, 5 min par défaut).
2. **Dépôt** : tout fichier audio ou vidéo (25 Mo au plus) posté dans ce salon est téléchargé et ajouté à la bibliothèque. Le bot réagit 🔊 pour confirmer, ou répond avec la raison du refus. Au démarrage, et quand le salon est choisi, les 1 000 derniers messages du salon sont relus pour importer les sons postés en son absence.
3. **`/random start`** (ou `§random`) : le bot rejoint ton salon vocal et joue un son au hasard, puis attend un délai aléatoire avant le suivant, et ainsi de suite. Le délai suit une loi exponentielle de moyenne l'intervalle configuré (au moins 3 s, au plus 5 fois la moyenne), donc impossible à prévoir. Le même son n'est pas joué deux fois de suite. Un changement d'intervalle s'applique dès le son suivant.
4. **Arrêt** : `/random stop` arrête les sons aléatoires (le bot reste connecté), `/stop` coupe seulement le son en cours, `/leave` déconnecte le bot. Il se déconnecte aussi tout seul quand il n'y a plus personne dans le salon vocal.
5. **`/sounds [page]`** (ou `§sounds 2`) : liste les sons, 10 par page, un message par son (numéro, nom, auteur, date, lien vers le message d'origine) avec une réaction ❌. **Réagir ❌** supprime le son (fichier compris). Seuls l'auteur du son et les membres ayant **Gérer les messages** le peuvent ; pour les autres, la réaction est retirée. Réagir ❌ sur le message d'origine dans le salon des sons fonctionne aussi. Les réactions fonctionnent même sur des listes postées avant un redémarrage.

6. **Déclencheurs vocaux** : le bot joue un son précis quand quelqu'un prononce un mot ou une phrase.
   - `/trigger add phrase:<mot ou phrase> son:<n°>` (ou `§trigger add 3 bonjour tout le monde`) : associe la phrase au son n° (voir `/sounds`). Majuscules, accents et ponctuation sont ignorés, et la phrase doit être prononcée en mots entiers (« chat » ne réagit pas à « château »). 100 déclencheurs au plus par serveur.
   - `/trigger list` (ou `§trigger`) : liste les déclencheurs. `/trigger remove phrase:<…>` : supprime (son auteur ou **Gérer les messages**). Supprimer un son supprime ses déclencheurs.
   - `/listen start [transcription]` (ou `§listen start [transcription]`) : le bot rejoint ton salon vocal, transcrit en direct ce qui est dit et joue le son dès qu'un déclencheur est reconnu, sans attendre la fin de la phrase. Avec `transcription`, chaque phrase reconnue est aussi écrite dans le salon de la commande. Un même déclencheur est joué au plus une fois toutes les 3 s. Les autres bots sont ignorés. Compatible avec `/random`.
   - `/listen stop` arrête l'écoute (le bot reste connecté). Le bot se déconnecte tout seul si le salon vocal est vide.
   - Nécessite un serveur Vosk et la variable `VOSK_URL` (voir [Reconnaissance vocale](#reconnaissance-vocale-vosk)). Sans elle, `/listen` répond que la fonction n'est pas configurée.

Données : `<DATA_DIR>/sounds.sqlite` (métadonnées et déclencheurs) et `<DATA_DIR>/sounds/<id du serveur>/` (fichiers). Un son supprimé reste noté dans la base, pour ne pas être réimporté depuis l'historique du salon.

Permissions à donner au bot à l'invitation : **Voir les salons**, **Envoyer des messages**, **Lire l'historique des messages**, **Ajouter des réactions**, **Se connecter**, **Parler**. **Gérer les messages** est facultatif : il permet de retirer la réaction ❌ d'une personne qui n'a pas le droit de supprimer. L'intent **Message Content** doit être activé sur le portail (pour lire les pièces jointes).

### Reconnaissance vocale (Vosk)

`/listen` s'appuie sur un serveur [Vosk](https://alphacephei.com/vosk/) qui tourne dans son propre conteneur. L'image `docker/vosk` contient le petit modèle français (`vosk-model-small-fr-0.22`) : environ 150 Mo de RAM, peu de CPU, pas de GPU. La précision est moyenne : suffisante pour repérer des mots-clés, préférer des mots distincts et courants. Pour un modèle plus précis (bien plus lourd : plusieurs Go de RAM) : `--build-arg VOSK_MODEL=vosk-model-fr-0.22`.

```sh
docker build -t zedboard/vosk docker/vosk
docker network create zedboard
docker run -d --name vosk --restart unless-stopped --network zedboard zedboard/vosk

# Le bot rejoint le même réseau et trouve Vosk par son nom
docker run -d --name soundbox --restart unless-stopped --network zedboard \
  --env-file apps/soundbox/.env -e DATA_DIR=/data -e VOSK_URL=ws://vosk:2700 \
  -v soundbox-data:/data zedboard/soundbox
```

- **Ne publie pas le port 2700** (pas de `-p`) : le protocole de Vosk permet au client de charger un autre modèle, il doit rester sur le réseau Docker interne.
- **En dev :** `docker run -d --name vosk -p 127.0.0.1:2700:2700 zedboard/vosk`, et `VOSK_URL=ws://127.0.0.1:2700` dans le `.env`.
- Après l'ajout de `/listen` et `/trigger`, relancer le déploiement des commandes.

## Bot `imposteur` : jeu d'ambiance

`apps/imposteur` anime une partie pour un groupe réuni en vocal. Tous les joueurs reçoivent le même mot, sauf un, l'imposteur, qui reçoit un mot proche (« plage » et « piscine ») sans être prévenu. Le bot distribue les mots et révèle la solution : les indices et le vote se font à l'oral, il ne les suit pas et ne désigne pas de gagnant. Il ne rejoint pas le salon vocal.

### Déroulement

1. **Créer** : `/imposteur themes:films, métiers, plats` poste le message de la partie dans le salon. De 1 à 10 thèmes libres, séparés par des virgules, 50 caractères au plus chacun. La personne qui lance la commande est l'hôte, inscrite d'office. Une seule partie à la fois par salon.
2. **S'inscrire** : boutons **Rejoindre** et **Quitter**, de 3 à 20 joueurs. Seul l'hôte peut **Lancer** ou **Annuler**. Sans lancement, la partie expire au bout de 15 minutes.
3. **Recevoir son mot** : au lancement, le bot tire un thème au hasard, demande à Claude un mot de ce thème, puis le mot le plus proche de celui-ci, et envoie son mot à chaque joueur en message privé. Le bouton **Voir mon mot** le réaffiche, visible par le joueur seul : il sert aussi de secours si les messages privés sont bloqués. Si la génération échoue, les inscriptions rouvrent et l'hôte peut relancer.
4. **Jouer** : le message affiche le thème et l'ordre de passage. Faites 2 tours, un seul mot indice chacun, puis votez à l'oral.
5. **Révéler** : dès qu'un joueur de la partie clique sur la réaction 👁️, le bot affiche l'imposteur et les deux mots. Une 👁️ posée avant le lancement ne compte pas : il faut la retirer, puis la remettre. Sans réaction, la révélation est automatique au bout de 2 heures.

À savoir :
- Les parties sont en mémoire : **un redémarrage du bot les perd**. Leurs boutons répondent alors que la partie est terminée ; il suffit d'en créer une autre.
- Supprimer le message d'une partie l'abandonne, sans rien révéler, et libère le salon.
- Les 50 dernières paires jouées sur le serveur sont transmises à l'IA pour qu'elle les évite. Cette liste est aussi perdue au redémarrage.
- `/imposteur` n'existe qu'en slash command, sur un serveur. Le bot fournit aussi `/config` et `/ping`. Si un salon du bot est choisi dans `/config`, `/imposteur` n'y fonctionne que là (et dans ses fils).

### Installation

Le détail de chaque étape est dans [Installation d'un bot](#installation-dun-bot). FFmpeg n'est pas nécessaire.

1. **Dépendances** : `pnpm install`.
2. **Application Discord** : crées-en une propre à ce bot sur le [portail développeur](https://discord.com/developers/applications). Copie l'**Application ID** (onglet **General Information**) et le token (onglet **Bot**, **Reset Token**). Dans l'onglet **Bot**, active **Message Content Intent**, puis **Save Changes**. C'est le seul intent privilégié requis.
3. **Invitation** (onglet **Installation**, Guild Install), puis ouvre le lien d'installation :
   - scopes : `bot` **et** `applications.commands` ;
   - permissions : voir le tableau ci-dessous.
4. **Clé Anthropic** : crée une clé d'API sur la [console Claude](https://platform.claude.com/settings/keys). Le compte doit avoir du crédit : chaque lancement de partie appelle le modèle `claude-haiku-5-5`. Les thèmes saisis et les mots déjà joués sont envoyés à l'API, pas les noms des joueurs.
5. **Configuration** : `cp apps/imposteur/.env.example apps/imposteur/.env`, puis remplis `DISCORD_TOKEN`, `DISCORD_CLIENT_ID` et `ANTHROPIC_API_KEY`, tous obligatoires, y compris pour `deploy`. `DISCORD_GUILD_ID` est conseillé pour un serveur de test. Ce fichier contient des secrets : il est ignoré par git, ne le commite pas.
6. **Commandes et lancement** :

```sh
pnpm --filter @zedboard/imposteur deploy   # déclare les slash commands auprès de Discord
pnpm --filter @zedboard/imposteur start    # ou dev, pour redémarrer à chaque modification
```

| Permission | Utilité |
|---|---|
| **Voir les salons** (`View Channels`) | accéder au salon de la partie |
| **Envoyer des messages** (`Send Messages`) | poster le message de la partie |
| **Envoyer des messages dans les fils** (`Send Messages in Threads`) | jouer dans un fil |
| **Ajouter des réactions** (`Add Reactions`) | poser la réaction 👁️. Sans elle, la partie continue et un joueur l'ajoute lui-même |
| **Voir les anciens messages** (`Read Message History`) | réagir au message de la partie |

« Intégrer des liens » (`Embed Links`) est inutile : les messages sont en texte.

### Docker

```sh
pnpm docker:build imposteur --no-ffmpeg

# Déployer les slash commands
docker run --rm --env-file apps/imposteur/.env zedboard/imposteur node src/deploy-commands.ts

# Lancer le bot
docker run -d --name imposteur --restart unless-stopped \
  --env-file apps/imposteur/.env -e DATA_DIR=/data \
  -v imposteur-data:/data zedboard/imposteur
```

`-e DATA_DIR=/data` est nécessaire si le `.env` vient de `.env.example` : son `DATA_DIR=data` placerait sinon la base hors du volume. Le volume ne garde que la configuration des serveurs (`/config`), pas les parties.
