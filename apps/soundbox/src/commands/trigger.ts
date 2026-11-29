import { type BotContext, defineCommand, splitMessage, UserError } from '@zedboard/core';
import { escapeMarkdown, type Guild, SlashCommandBuilder } from 'discord.js';
import { normalizeSpeech } from '../listen/match.ts';
import { canDelete } from '../sounds/library.ts';
import { soundStore, type Trigger } from '../sounds/store.ts';

const MAX_TRIGGERS = 100;
const PHRASE_MAX_LENGTH = 100;

const formatTrigger = (t: Trigger) =>
  `« ${escapeMarkdown(t.phrase)} » → **#${t.soundId} · ${escapeMarkdown(t.soundName)}** — par <@${t.authorId}>`;

function add(guild: Guild, authorId: string, phrase: string, soundId: number, ctx: BotContext) {
  const store = soundStore();
  const key = normalizeSpeech(phrase);
  if (!key) throw new UserError('Le déclencheur doit contenir au moins un mot.');
  if (phrase.length > PHRASE_MAX_LENGTH) {
    throw new UserError(`Le déclencheur fait au plus ${PHRASE_MAX_LENGTH} caractères.`);
  }

  const sound = store.get(guild.id, soundId);
  if (!sound) throw new UserError(`Le son #${soundId} n'existe pas. Liste des sons : /sounds.`);

  const existing = store.findTrigger(guild.id, key);
  if (existing) {
    throw new UserError(
      `Ce déclencheur existe déjà : ${formatTrigger(existing)}. Supprime-le d'abord avec \`/trigger remove\`.`,
    );
  }
  if (store.countTriggers(guild.id) >= MAX_TRIGGERS) {
    throw new UserError(`Il y a déjà ${MAX_TRIGGERS} déclencheurs sur ce serveur : supprimes-en.`);
  }

  const trigger = store.addTrigger({
    guildId: guild.id,
    phrase,
    key,
    soundId: sound.id,
    soundName: sound.name,
    authorId,
  });
  ctx.logger.info(`Déclencheur « ${phrase} » → son #${sound.id} ajouté sur ${guild.name}`);
  return `✅ ${formatTrigger(trigger)}\nIl sera joué quand quelqu'un le dira pendant \`/listen start\`.`;
}

async function remove(guild: Guild, userId: string, phrase: string, ctx: BotContext) {
  const store = soundStore();
  const trigger = store.findTrigger(guild.id, normalizeSpeech(phrase));
  if (!trigger) throw new UserError('Déclencheur introuvable. Liste : `/trigger list`.');
  if (!(await canDelete(trigger, userId, guild))) {
    throw new UserError(
      'Seul son auteur ou un modérateur (Gérer les messages) peut supprimer ce déclencheur.',
    );
  }
  store.removeTrigger(trigger.id);
  ctx.logger.info(`Déclencheur « ${trigger.phrase} » supprimé sur ${guild.name} par ${userId}`);
  return `🗑️ Déclencheur « ${escapeMarkdown(trigger.phrase)} » supprimé.`;
}

/** Liste découpée en messages de 2000 caractères au plus. */
function list(guild: Guild): string[] {
  const triggers = soundStore().listTriggers(guild.id);
  if (triggers.length === 0) {
    return [
      'Aucun déclencheur. Ajoutes-en un avec `/trigger add` (ex. `/trigger add phrase:bonjour son:3`).',
    ];
  }
  return splitMessage(
    [`🎙️ **${triggers.length} déclencheur(s)**`, ...triggers.map(formatTrigger)].join('\n'),
  );
}

const usage =
  'Usage : `trigger add <n° du son> <mot ou phrase>`, `trigger remove <mot ou phrase>` ou `trigger list`.';

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('trigger')
    .setDescription('Mots qui déclenchent un son pendant /listen')
    .addSubcommand((s) =>
      s
        .setName('add')
        .setDescription('Joue un son quand ce mot (ou cette phrase) est prononcé en vocal')
        .addStringOption((o) =>
          o
            .setName('phrase')
            .setDescription('Mot ou phrase à reconnaître')
            .setRequired(true)
            .setMaxLength(PHRASE_MAX_LENGTH),
        )
        .addIntegerOption((o) =>
          o
            .setName('son')
            .setDescription('Numéro du son (voir /sounds)')
            .setRequired(true)
            .setMinValue(1),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('remove')
        .setDescription('Supprime un déclencheur')
        .addStringOption((o) =>
          o.setName('phrase').setDescription('Mot ou phrase du déclencheur').setRequired(true),
        ),
    )
    .addSubcommand((s) => s.setName('list').setDescription('Liste les déclencheurs')),
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    const { guild, user, options } = interaction;
    const reply = { allowedMentions: { parse: [] } } as const;

    switch (options.getSubcommand()) {
      case 'add': {
        const text = add(
          guild,
          user.id,
          options.getString('phrase', true).trim(),
          options.getInteger('son', true),
          ctx,
        );
        await interaction.reply({ ...reply, content: text });
        return;
      }
      case 'remove':
        await interaction.reply({
          ...reply,
          content: await remove(guild, user.id, options.getString('phrase', true), ctx),
        });
        return;
      default: {
        const [first = '', ...rest] = list(guild);
        await interaction.reply({ ...reply, content: first });
        for (const content of rest) await interaction.followUp({ ...reply, content });
      }
    }
  },
  // §trigger add <n°> <phrase…> | §trigger remove <phrase…> | §trigger list
  async executeMessage(message, [action = 'list', ...args], ctx) {
    if (!message.inGuild()) {
      throw new UserError('Cette commande ne fonctionne que sur un serveur.');
    }
    const reply = { allowedMentions: { parse: [] } } as const;
    switch (action.toLowerCase()) {
      case 'add': {
        const [soundId = '', ...words] = args;
        const id = Number.parseInt(soundId.replace(/^#/, ''), 10);
        if (!id || words.length === 0) throw new UserError(usage);
        const text = add(message.guild, message.author.id, words.join(' '), id, ctx);
        await message.reply({ ...reply, content: text });
        return;
      }
      case 'remove':
        if (args.length === 0) throw new UserError(usage);
        await message.reply({
          ...reply,
          content: await remove(message.guild, message.author.id, args.join(' '), ctx),
        });
        return;
      case 'list':
        for (const content of list(message.guild)) await message.reply({ ...reply, content });
        return;
      default:
        throw new UserError(usage);
    }
  },
});
