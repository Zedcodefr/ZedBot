import {
  entersState,
  getVoiceConnection,
  getVoiceConnections,
  joinVoiceChannel,
  type VoiceConnection,
  VoiceConnectionStatus,
} from '@discordjs/voice';
import {
  type BaseInteraction,
  type Client,
  GatewayIntentBits,
  type Guild,
  Message,
  type VoiceBasedChannel,
} from 'discord.js';
import { UserError } from './errors.ts';

export interface JoinVoiceOptions {
  /**
   * Le bot se met en sourdine (n'entend pas le salon).
   * Par défaut : l'état actuel si le bot est déjà connecté (ex. pendant une écoute), sinon true.
   */
  selfDeaf?: boolean;
  /** Le bot coupe son micro. Par défaut : l'état actuel si le bot est déjà connecté, sinon false. */
  selfMute?: boolean;
  /** Délai maximal pour que la connexion soit prête, en ms. Par défaut : 15 000. */
  timeoutMs?: number;
}

// Connexions sur lesquelles la reconnexion automatique est déjà branchée
const managed = new WeakSet<VoiceConnection>();

/**
 * Les connexions vocales sont regroupées par bot (id du client) : plusieurs bots
 * peuvent ainsi cohabiter dans un même processus sans partager leurs connexions.
 */
const groupOf = (client: Client) => client.user?.id ?? 'default';

/**
 * Connecte le bot au salon vocal donné et attend que la connexion soit prête.
 * Si le bot est déjà dans un autre salon du serveur, il y est déplacé.
 * Si il est déjà connecté à ce salon, la connexion existante est renvoyée.
 */
export async function joinVoice(
  channel: VoiceBasedChannel,
  options: JoinVoiceOptions = {},
): Promise<VoiceConnection> {
  const group = groupOf(channel.client);
  const existing = getVoiceConnection(channel.guild.id, group);
  const { timeoutMs = 15_000 } = options;
  const selfDeaf = options.selfDeaf ?? existing?.joinConfig.selfDeaf ?? true;
  const selfMute = options.selfMute ?? existing?.joinConfig.selfMute ?? false;

  if (
    existing?.joinConfig.channelId === channel.id &&
    existing.state.status === VoiceConnectionStatus.Ready
  ) {
    if (existing.joinConfig.selfDeaf !== selfDeaf || existing.joinConfig.selfMute !== selfMute) {
      existing.rejoin({ channelId: channel.id, selfDeaf, selfMute });
    }
    return existing;
  }

  if (!channel.joinable) {
    throw new UserError(
      `Je ne peux pas rejoindre ${channel} : permission manquante ou salon plein.`,
    );
  }

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
    selfDeaf,
    selfMute,
    group,
  });

  if (!managed.has(connection)) {
    managed.add(connection);
    connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        // Déconnexion temporaire (changement de région, déplacement par un modo…) :
        // discord.js tente de se reconnecter seul, on lui laisse 5 s.
        await Promise.race([
          entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
      } catch {
        // Déconnexion définitive (bot expulsé du salon, salon supprimé…)
        connection.destroy();
      }
    });
  }

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, timeoutMs);
  } catch (error) {
    connection.destroy();
    throw new Error(`Connexion au salon vocal ${channel.name} (${channel.id}) impossible`, {
      cause: error,
    });
  }

  return connection;
}

/**
 * Connecte le bot au salon vocal dans lequel se trouve l'auteur de la commande
 * (slash command ou message avec préfixe).
 * Nécessite l'intent `GuildVoiceStates` pour connaître le salon de l'utilisateur.
 */
export async function joinMemberVoice(
  source: BaseInteraction | Message,
  options?: JoinVoiceOptions,
): Promise<VoiceConnection> {
  if (!source.client.options.intents.has(GatewayIntentBits.GuildVoiceStates)) {
    throw new Error(
      "joinMemberVoice nécessite l'intent GuildVoiceStates : ajoute-le dans createBot({ intents }).",
    );
  }

  const member =
    source instanceof Message ? source.member : source.inCachedGuild() ? source.member : null;
  if (!member) {
    throw new UserError('Cette commande ne fonctionne que sur un serveur.');
  }

  const channel = member.voice.channel;
  if (!channel) {
    throw new UserError('Tu dois être dans un salon vocal.');
  }

  return joinVoice(channel, options);
}

/** Connexion vocale actuelle du bot sur ce serveur, s'il en a une. */
export function getBotVoiceConnection(guild: Guild): VoiceConnection | undefined {
  return getVoiceConnection(guild.id, groupOf(guild.client));
}

/** Déconnecte le bot du salon vocal de ce serveur. Renvoie false s'il n'était connecté nulle part. */
export function leaveVoice(guild: Guild): boolean {
  const connection = getBotVoiceConnection(guild);
  connection?.destroy();
  return connection !== undefined;
}

/** Ferme toutes les connexions vocales du bot (utilisé à l'arrêt). */
export function leaveAllVoice(client: Client): void {
  for (const connection of getVoiceConnections(groupOf(client))?.values() ?? []) {
    connection.destroy();
  }
}
