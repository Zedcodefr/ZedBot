import {
  type BotContext,
  type Command,
  DEFAULT_PREFIX,
  defineCommand,
  type GuildConfig,
  PREFIX_MAX_LENGTH,
  sendMessage,
  UserError,
  validatePrefix,
} from '@zedboard/core';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  DiscordAPIError,
  EmbedBuilder,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  InteractionContextType,
  LabelBuilder,
  type MessageComponentInteraction,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  RESTJSONErrorCodes,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';

/** Clés de GuildConfig qui contiennent un texte (ID de salon…). */
export type StringConfigKey = {
  [K in keyof GuildConfig]-?: NonNullable<GuildConfig[K]> extends string ? K : never;
}[keyof GuildConfig];

/** Réglage « salon » : un menu déroulant des salons textuels du serveur. */
export interface ChannelSetting {
  kind: 'channel';
  /** Clé de GuildConfig où est stocké l'ID du salon. */
  key: StringConfigKey;
  /** Nom du réglage, ex. « Salon des commandes ». */
  label: string;
  /** Valeur affichée quand aucun salon n'est choisi, ex. « tous les salons ». */
  noneLabel: string;
  /** Appelé après un changement (`null` : salon retiré). Les erreurs sont loggées. */
  onChange?(channel: GuildTextBasedChannel | null, guild: Guild, ctx: BotContext): unknown;
}

/** Réglage « texte » : un bouton qui ouvre une fenêtre de saisie. */
export interface TextSetting {
  kind: 'text';
  /** Identifiant unique du réglage (utilisé dans les customId). */
  id: string;
  /** Nom du réglage : bouton, titre de la fenêtre et ligne du résumé. */
  label: string;
  /** Aide affichée sous le champ de saisie (100 caractères au plus). */
  hint: string;
  maxLength: number;
  /** Valeur actuelle, pré-remplie dans la fenêtre de saisie. */
  get(guild: Guild, ctx: BotContext): string;
  /** Texte du résumé. Par défaut : la valeur actuelle entre accents graves. */
  display?(guild: Guild, ctx: BotContext): string;
  /**
   * Valide et enregistre la saisie, puis renvoie le message de confirmation.
   * Lever une `UserError` si la saisie est invalide : son message est affiché.
   */
  set(value: string, guild: Guild, ctx: BotContext): string;
}

export type ConfigSetting = ChannelSetting | TextSetting;

const PAGE_SIZE = 24; // 25 options au maximum par menu, dont une pour « aucun salon »
const MAX_ROWS = 5; // lignes de composants par message
const BUTTONS_PER_ROW = 5;
const IDLE_TIMEOUT_MS = 5 * 60_000;
const MODAL_TIMEOUT_MS = 2 * 60_000;
const COLOR = { pending: 0x5865f2, done: 0x57f287, off: 0x99aab5 } as const;
const NONE = 'none';

const ID = {
  channel: 'config:channel:',
  text: 'config:text:',
  modal: 'config:modal:',
  input: 'config:input',
  prev: 'config:prev',
  next: 'config:next',
  close: 'config:close',
} as const;

/** Salon des commandes : les commandes lancées ailleurs sont refusées. */
export const botChannelSetting: ChannelSetting = {
  kind: 'channel',
  key: 'botChannelId',
  label: 'Salon des commandes',
  noneLabel: 'tous les salons',
  async onChange(channel, guild, ctx) {
    if (!channel) return;
    const prefix = ctx.config.getPrefix(guild.id);
    await sendMessage(
      channel,
      `Ce salon est maintenant le salon des commandes du bot (préfixe \`${prefix}\` ou slash commands).`,
    );
  },
};

/** Préfixe des commandes par message. */
export const prefixSetting: TextSetting = {
  kind: 'text',
  id: 'prefix',
  label: 'Préfixe',
  hint: `1 à ${PREFIX_MAX_LENGTH} caractères, sans espace. Par défaut : ${DEFAULT_PREFIX}`,
  maxLength: PREFIX_MAX_LENGTH,
  get: (guild, ctx) => ctx.config.getPrefix(guild.id),
  display(guild, ctx) {
    const prefix = ctx.config.getPrefix(guild.id);
    return `\`${prefix}\`${prefix === DEFAULT_PREFIX ? ' (par défaut)' : ''}`;
  },
  set(prefix, guild, ctx) {
    const error = validatePrefix(prefix);
    if (error) throw new UserError(error);
    // Le préfixe par défaut n'est pas stocké : il suivra un éventuel changement de DEFAULT_PREFIX
    ctx.config.update(guild.id, { prefix: prefix === DEFAULT_PREFIX ? undefined : prefix });
    return `Préfixe : \`${prefix}\` (ex. \`${prefix}ping\`).`;
  },
};

/** Réglages de la commande `config` par défaut. */
export const defaultConfigSettings: ConfigSetting[] = [botChannelSetting, prefixSetting];

// Une seule session de configuration à la fois par utilisateur et par serveur
const sessions = new Map<string, { stop(reason: string): void }>();

/**
 * Crée une commande /config avec les réglages donnés. Un bot peut ajouter les siens :
 *   createConfigCommand([...defaultConfigSettings, monReglage])
 */
export function createConfigCommand(settings: ConfigSetting[] = defaultConfigSettings): Command {
  const channelCount = settings.filter((s) => s.kind === 'channel').length;
  // Dans le pire cas : ◀ ▶ + un bouton par réglage texte + Terminer
  const buttonCount = 2 + (settings.length - channelCount) + 1;
  if (channelCount + Math.ceil(buttonCount / BUTTONS_PER_ROW) > MAX_ROWS) {
    throw new Error('Trop de réglages pour /config : 5 lignes de composants au maximum.');
  }

  return defineCommand({
    data: new SlashCommandBuilder()
      .setName('config')
      .setDescription('Configure le bot pour ce serveur (en message privé)')
      .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
      .setContexts(InteractionContextType.Guild),
    anyChannel: true,
    async execute(interaction, ctx) {
      if (!interaction.inCachedGuild()) {
        throw new UserError('Cette commande ne fonctionne que sur un serveur.');
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const url = await startConfigSession(interaction.member, settings, ctx);
      await interaction.editReply(
        `Je t'ai envoyé un message privé pour configurer le bot : ${url}`,
      );
    },
    async executeMessage(message, _args, ctx) {
      if (!message.inGuild() || !message.member) {
        throw new UserError('Cette commande ne fonctionne que sur un serveur.');
      }
      // Contrairement à la slash command, rien ne masque la commande par préfixe : on vérifie ici
      if (!message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
        throw new UserError('Il faut la permission « Gérer le serveur » pour configurer le bot.');
      }
      await startConfigSession(message.member, settings, ctx);
      await message.reply('Je t’ai envoyé un message privé pour configurer le bot.');
    },
  });
}

export default createConfigCommand();

/** Ouvre la configuration du serveur en MP avec `member`. Renvoie le lien du MP. */
async function startConfigSession(
  member: GuildMember,
  settings: ConfigSetting[],
  ctx: BotContext,
): Promise<string> {
  const { guild, user } = member;
  const channels = listCandidateChannels(guild, member);
  if (channels.length === 0) {
    throw new UserError('Aucun salon textuel où je peux écrire et que tu peux voir.');
  }

  const state = { page: 0 };
  const render = (notice?: string) =>
    renderMenu(guild, ctx, settings, channels, state.page, notice);

  const dm = await sendMessage(user, render())
    .then(([message]) => message)
    .catch((error) => {
      if (
        error instanceof DiscordAPIError &&
        error.code === RESTJSONErrorCodes.CannotSendMessagesToThisUser
      ) {
        throw new UserError(
          "Je n'arrive pas à t'envoyer de message privé. Autorise les MP des membres de ce serveur (Paramètres de confidentialité du serveur), puis relance la commande.",
        );
      }
      throw error;
    });
  if (!dm) throw new Error("Le MP de configuration n'a pas été envoyé");

  const key = `${guild.id}:${user.id}`;
  sessions.get(key)?.stop('replaced');

  const collector = dm.createMessageComponentCollector({
    filter: (i) => i.user.id === user.id,
    idle: IDLE_TIMEOUT_MS,
  });
  sessions.set(key, collector);

  const handle = async (i: MessageComponentInteraction) => {
    // Les droits ont pu changer depuis le lancement de la commande
    const fresh = await guild.members.fetch(user.id).catch(() => null);
    if (!fresh?.permissions.has(PermissionFlagsBits.ManageGuild)) {
      await i.update(finalMessage('Tu n’as plus la permission de gérer ce serveur.', COLOR.off));
      collector.stop('forbidden');
      return;
    }

    if (i.customId === ID.prev || i.customId === ID.next) {
      state.page += i.customId === ID.next ? 1 : -1;
      await i.update(render());
      return;
    }

    if (i.customId === ID.close) {
      await i.update(finalMessage(summary(guild, ctx, settings), COLOR.done));
      collector.stop('done');
      return;
    }

    const setting = settings.find((s) => customIdOf(s) === i.customId);
    if (setting?.kind === 'channel' && i.isStringSelectMenu()) {
      await selectChannel(i, setting, guild, ctx, render);
    } else if (setting?.kind === 'text') {
      await askText(i, setting, guild, ctx, render);
    }
  };

  collector.on('collect', (i) =>
    handle(i).catch((error) => ctx.logger.error('Erreur pendant la configuration', error)),
  );

  collector.on('end', async (_, reason) => {
    if (sessions.get(key) === collector) sessions.delete(key);

    const endMessages: Record<string, string> = {
      idle: `Configuration expirée après 5 minutes d'inactivité.\n\n${summary(guild, ctx, settings)}`,
      replaced: 'Configuration remplacée par une nouvelle session.',
    };
    const text = endMessages[reason];
    if (text) await dm.edit(finalMessage(text, COLOR.off)).catch(() => {});
  });

  return dm.url;
}

const customIdOf = (setting: ConfigSetting) =>
  setting.kind === 'channel' ? `${ID.channel}${setting.key}` : `${ID.text}${setting.id}`;

type Render = (notice?: string) => ReturnType<typeof renderMenu>;

/** Enregistre le salon choisi dans le menu (ou le retire). */
async function selectChannel(
  i: MessageComponentInteraction & { values: string[] },
  setting: ChannelSetting,
  guild: Guild,
  ctx: BotContext,
  render: Render,
) {
  const value = i.values[0] ?? NONE;
  const channel = value === NONE ? null : guild.channels.cache.get(value);
  if (channel !== null && !channel?.isSendable()) {
    await i.update(render('❌ Ce salon n’existe plus, choisis-en un autre.'));
    return;
  }
  // isSendable() inclut les salons vocaux : on ne propose que des salons textuels du serveur
  const textChannel = channel as GuildTextBasedChannel | null;

  ctx.config.update(guild.id, { [setting.key]: textChannel?.id });
  ctx.logger.info(
    `${setting.label} sur ${guild.name} : ${textChannel ? `#${textChannel.name}` : setting.noneLabel} (par ${i.user.tag})`,
  );
  await i.update(
    render(`✅ ${setting.label} : ${textChannel ? `${textChannel}` : setting.noneLabel}.`),
  );

  try {
    await setting.onChange?.(textChannel, guild, ctx);
  } catch (error) {
    ctx.logger.warn(`Erreur après le changement de « ${setting.label} »`, error);
  }
}

/** Ouvre une fenêtre de saisie pour un réglage texte, puis l'enregistre. */
async function askText(
  i: MessageComponentInteraction,
  setting: TextSetting,
  guild: Guild,
  ctx: BotContext,
  render: Render,
) {
  const modalId = `${ID.modal}${setting.id}:${i.id}`;
  await i.showModal(
    new ModalBuilder()
      .setCustomId(modalId)
      .setTitle(setting.label)
      .addLabelComponents(
        new LabelBuilder()
          .setLabel(setting.label)
          .setDescription(setting.hint)
          .setTextInputComponent(
            new TextInputBuilder()
              .setCustomId(ID.input)
              .setStyle(TextInputStyle.Short)
              .setMinLength(1)
              .setMaxLength(setting.maxLength)
              .setValue(setting.get(guild, ctx))
              .setRequired(true),
          ),
      ),
  );

  const submit = await i
    .awaitModalSubmit({
      filter: (s) => s.customId === modalId && s.user.id === i.user.id,
      time: MODAL_TIMEOUT_MS,
    })
    .catch(() => null); // fenêtre fermée ou délai dépassé : rien à faire
  if (!submit?.isFromMessage()) return;

  const value = submit.fields.getTextInputValue(ID.input).trim();
  let confirmation: string;
  try {
    confirmation = setting.set(value, guild, ctx);
  } catch (error) {
    if (!(error instanceof UserError)) throw error;
    await submit.update(render(`❌ ${error.message}`));
    return;
  }

  ctx.logger.info(`${setting.label} sur ${guild.name} : ${value} (par ${i.user.tag})`);
  await submit.update(render(`✅ ${confirmation}`));
}

/** Salons textuels où le bot peut écrire et que le membre peut voir, dans l'ordre du serveur. */
function listCandidateChannels(guild: Guild, member: GuildMember): GuildTextBasedChannel[] {
  const me = guild.members.me;
  if (!me) return [];

  return guild.channels.cache
    .filter(
      (
        c,
      ): c is Extract<typeof c, { type: ChannelType.GuildText | ChannelType.GuildAnnouncement }> =>
        c.type === ChannelType.GuildText || c.type === ChannelType.GuildAnnouncement,
    )
    .filter(
      (c) =>
        c
          .permissionsFor(me)
          .has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages]) &&
        c.permissionsFor(member).has(PermissionFlagsBits.ViewChannel),
    )
    .sort((a, b) => a.rawPosition - b.rawPosition)
    .map((c) => c);
}

function summary(guild: Guild, ctx: BotContext, settings: ConfigSetting[]) {
  const config = ctx.config.get(guild.id);
  const lines = settings.map((s) => {
    if (s.kind === 'text') {
      return `${s.label} : ${s.display ? s.display(guild, ctx) : `\`${s.get(guild, ctx)}\``}`;
    }
    const channelId = config[s.key];
    return `${s.label} : ${channelId ? `<#${channelId}>` : s.noneLabel}`;
  });
  return [`**Configuration de ${guild.name}**`, ...lines].join('\n');
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function renderMenu(
  guild: Guild,
  ctx: BotContext,
  settings: ConfigSetting[],
  channels: GuildTextBasedChannel[],
  page: number,
  notice?: string,
) {
  const config = ctx.config.get(guild.id);
  const pageCount = Math.ceil(channels.length / PAGE_SIZE);
  const pageChannels = channels.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const lines = [
    summary(guild, ctx, settings),
    '',
    'Choisis les salons dans les menus, ou utilise les boutons. Les changements sont enregistrés immédiatement.',
  ];
  if (notice) lines.unshift(notice, '');

  const embed = new EmbedBuilder()
    .setColor(COLOR.pending)
    .setDescription(lines.join('\n'))
    .setFooter({ text: "La session expire après 5 minutes d'inactivité." });

  const selects = settings
    .filter((s) => s.kind === 'channel')
    .map((s) => {
      const current = config[s.key];
      return new StringSelectMenuBuilder()
        .setCustomId(customIdOf(s))
        .setPlaceholder(s.label)
        .addOptions(
          { label: capitalize(s.noneLabel).slice(0, 100), value: NONE, description: s.label },
          ...pageChannels.map((c) => ({
            label: `#${c.name}`.slice(0, 100),
            value: c.id,
            description: c.parent?.name.slice(0, 100),
            default: c.id === current,
          })),
        );
    });

  const buttons: ButtonBuilder[] = [];
  if (pageCount > 1) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(ID.prev)
        .setLabel('◀')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page === 0),
      new ButtonBuilder()
        .setCustomId(ID.next)
        .setLabel(`▶ ${page + 1}/${pageCount}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= pageCount - 1),
    );
  }
  for (const s of settings) {
    if (s.kind !== 'text') continue;
    buttons.push(
      new ButtonBuilder()
        .setCustomId(customIdOf(s))
        .setLabel(`Changer : ${s.label}`.slice(0, 80))
        .setStyle(ButtonStyle.Primary),
    );
  }
  buttons.push(
    new ButtonBuilder().setCustomId(ID.close).setLabel('Terminer').setStyle(ButtonStyle.Success),
  );

  const buttonRows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let start = 0; start < buttons.length; start += BUTTONS_PER_ROW) {
    buttonRows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        buttons.slice(start, start + BUTTONS_PER_ROW),
      ),
    );
  }

  return {
    embeds: [embed],
    components: [
      ...selects.map((select) =>
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),
      ),
      ...buttonRows,
    ],
  };
}

function finalMessage(text: string, color: number) {
  return { embeds: [new EmbedBuilder().setColor(color).setDescription(text)], components: [] };
}
