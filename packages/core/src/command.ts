import type {
  ChatInputCommandInteraction,
  Message,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { BotContext } from './bot.ts';

export interface Command {
  /** Un `SlashCommandBuilder` (ou tout objet exposant `name` et `toJSON()`). */
  data: { name: string; toJSON(): RESTPostAPIChatInputApplicationCommandsJSONBody };
  /**
   * Autorise la commande hors du salon du bot (voir `GuildConfig.botChannelId`).
   * Utile pour les commandes d'administration comme /config.
   */
  anyChannel?: boolean;
  /** Exécution en slash command (`/nom`). */
  execute(interaction: ChatInputCommandInteraction, ctx: BotContext): unknown;
  /**
   * Exécution par préfixe (`§nom arg1 arg2`). Sans cette méthode, la commande n'est
   * disponible qu'en slash. `args` contient les mots qui suivent le nom de la commande.
   */
  executeMessage?(message: Message, args: string[], ctx: BotContext): unknown;
  /** Autres noms acceptés avec le préfixe (ex. ['p'] pour `§p`). */
  aliases?: string[];
}

export const defineCommand = (command: Command): Command => command;
