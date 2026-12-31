import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  escapeMarkdown,
  type MessageMentionOptions,
} from 'discord.js';
import {
  type GameView,
  LOBBY_TIMEOUT_MS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  REVEAL_TIMEOUT_MS,
  type Solution,
} from '../game/index.ts';

export const REVEAL_EMOJI = '👁️';

export const BUTTON_PREFIX = 'imposteur:';
export type ButtonAction = 'rejoindre' | 'quitter' | 'lancer' | 'annuler' | 'mot';

/** Contenu d'un message, valable pour un envoi comme pour une édition. */
export interface GameMessage {
  content: string;
  components: ActionRowBuilder<ButtonBuilder>[];
  allowedMentions: MessageMentionOptions;
}

/** Inscriptions ouvertes. `notice` explique un retour aux inscriptions (§F3.4). */
export function lobbyMessage(game: GameView, notice?: string): GameMessage {
  return message(
    [
      '## 🕵️ Imposteur : inscriptions ouvertes',
      ...(notice ? [`⚠️ ${notice}`] : []),
      ...lobbySummary(game),
      '',
      `Il faut au moins ${MIN_PLAYERS} joueurs. Seul l'hôte peut lancer ou annuler. Sans lancement, la partie expire au bout de ${LOBBY_TIMEOUT_MS / 60_000} minutes.`,
    ],
    [
      button(game, 'rejoindre', 'Rejoindre', ButtonStyle.Primary),
      button(game, 'quitter', 'Quitter', ButtonStyle.Secondary),
      button(game, 'lancer', 'Lancer', ButtonStyle.Success),
      button(game, 'annuler', 'Annuler', ButtonStyle.Danger),
    ],
  );
}

/** Mots en cours de génération : plus aucun bouton. */
export function preparationMessage(game: GameView): GameMessage {
  return message(['## 🕵️ Imposteur : préparation des mots…', ...lobbySummary(game)]);
}

export interface DeliveryProblems {
  /** Joueurs dont le message privé a été refusé (§F4.5). */
  refused?: readonly string[];
  /** Le bot n'a pas pu poser la réaction de révélation. */
  reactionMissing?: boolean;
}

/** Partie en cours. */
export function gameMessage(
  game: GameView,
  { refused = [], reactionMissing = false }: DeliveryProblems = {},
): GameMessage {
  return message(
    [
      '## 🕵️ Imposteur : à vous de jouer',
      `**Thème :** ${escapeText(game.theme ?? '')}`,
      '**Ordre de passage :**',
      ...game.order.map((id, i) => `${i + 1}. ${mention(id)}`),
      '',
      'Chacun reçoit son mot en message privé, ou avec le bouton « Voir mon mot ». Faites **2 tours** à l’oral, avec **un seul mot indice** chacun, puis votez à l’oral pour désigner l’imposteur.',
      ...(refused.length > 0
        ? [
            `📪 Message privé refusé : ${refused.map(mention).join(', ')}. Utilisez le bouton « Voir mon mot ».`,
          ]
        : []),
      '',
      reactionMissing
        ? `Pour révéler la solution, un joueur ajoute lui-même la réaction ${REVEAL_EMOJI} à ce message (je n’ai pas pu la poser).`
        : `Pour révéler la solution, un joueur clique sur la réaction ${REVEAL_EMOJI}.`,
      `Si tu l’avais déjà mise avant le lancement, retire-la puis remets-la. Révélation automatique au bout de ${REVEAL_TIMEOUT_MS / 3_600_000} heures.`,
    ],
    [button(game, 'mot', 'Voir mon mot', ButtonStyle.Primary)],
  );
}

/**
 * Mot secret d'un joueur, en message privé ou en réponse éphémère. Ne reçoit que le mot :
 * le message ne peut donc rien dire du rôle du joueur (§F4.2).
 */
export function secretMessage(word: string): GameMessage {
  return message([
    `🤫 Ton mot : **${escapeText(word)}**`,
    'Garde-le pour toi. À ton tour, donne à l’oral un seul mot indice.',
  ]);
}

export function solutionMessage(solution: Solution): GameMessage {
  return message([
    `## ${REVEAL_EMOJI} Imposteur : révélation`,
    `**L’imposteur :** ${mention(solution.impostorId)}`,
    `**Son mot :** ${escapeText(solution.impostorWord)}`,
    `**Le mot des autres :** ${escapeText(solution.commonWord)}`,
    `**Thème :** ${escapeText(solution.theme)}`,
  ]);
}

export function cancelledMessage(): GameMessage {
  return message(['## 🕵️ Imposteur', 'Partie annulée par l’hôte.']);
}

export function expiredMessage(): GameMessage {
  return message(['## 🕵️ Imposteur', 'Partie expirée : elle n’a pas été lancée à temps.']);
}

function lobbySummary(game: GameView): string[] {
  return [
    `**Hôte :** ${mention(game.hostId)}`,
    `**Thèmes :** ${game.themes.map(escapeText).join(', ')}`,
    `**Joueurs (${game.players.length}/${MAX_PLAYERS}) :** ${game.players.map(mention).join(', ')}`,
  ];
}

// Du texte plutôt qu'un embed : Discord retire les embeds d'un bot sans « Intégrer des liens »
function message(lines: string[], buttons: ButtonBuilder[] = []): GameMessage {
  return {
    content: lines.join('\n'),
    components:
      buttons.length > 0 ? [new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons)] : [], // liste vide : retire les boutons lors d'une édition
    allowedMentions: { parse: [] },
  };
}

function button(game: GameView, action: ButtonAction, label: string, style: ButtonStyle) {
  return new ButtonBuilder()
    .setCustomId(`${BUTTON_PREFIX}${action}:${game.id}`)
    .setLabel(label)
    .setStyle(style);
}

const mention = (userId: string) => `<@${userId}>`;

/** Neutralise le markdown et les mentions d'un texte venant d'un joueur ou de l'IA. */
const escapeText = (text: string) =>
  escapeMarkdown(text, { maskedLink: true }).replaceAll('<', '\\<');
