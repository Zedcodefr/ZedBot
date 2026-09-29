import { type ChildProcessByStdio, spawn } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import {
  type AudioPlayer,
  type AudioPlayerState,
  AudioPlayerStatus,
  type AudioResource,
  createAudioPlayer,
  createAudioResource,
  entersState,
  StreamType,
  type VoiceConnection,
  VoiceConnectionStatus,
} from '@discordjs/voice';

/**
 * Son à jouer :
 * - chemin d'un fichier local ou URL http(s) (lu par FFmpeg) ;
 * - Buffer (ex. `(await downloadUserAttachment(...)).data`) ;
 * - flux Readable.
 */
export type SoundSource = string | Buffer | Readable;

export interface PlaySoundOptions {
  /** Volume, de 0 à 2. Par défaut : 1. */
  volume?: number;
  /** Chemin du binaire FFmpeg. Par défaut : $FFMPEG_PATH, sinon "ffmpeg" (cherché dans le PATH). */
  ffmpegPath?: string;
}

/** `finished` : le son a été joué jusqu'au bout. `stopped` : interrompu (stopSound, autre son, déconnexion). */
export type PlaySoundResult = 'finished' | 'stopped';

// Un lecteur par connexion vocale, créé à la première lecture
const players = new WeakMap<VoiceConnection, AudioPlayer>();
// Sons arrêtés volontairement (stopSound, déconnexion), pour les distinguer d'une fin normale
const interrupted = new WeakSet<AudioResource>();

function interrupt(player: AudioPlayer): boolean {
  if (player.state.status === AudioPlayerStatus.Idle) return false;
  interrupted.add(player.state.resource);
  return player.stop(true);
}

function getPlayer(connection: VoiceConnection): AudioPlayer {
  let player = players.get(connection);
  if (!player) {
    const created = createAudioPlayer();
    connection.subscribe(created);
    connection.on(VoiceConnectionStatus.Destroyed, () => interrupt(created));
    players.set(connection, created);
    player = created;
  }
  return player;
}

/**
 * Joue un son dans le salon vocal de la connexion (obtenue avec `joinVoice` ou `joinMemberVoice`).
 * Tous les formats lisibles par FFmpeg sont acceptés (mp3, wav, ogg, m4a, flac, vidéos…).
 * Si un son est déjà en cours sur cette connexion, il est remplacé.
 * La promesse se résout à la fin de la lecture ; elle est rejetée si le son est illisible.
 */
export async function playSound(
  connection: VoiceConnection,
  source: SoundSource,
  { volume = 1, ffmpegPath = process.env.FFMPEG_PATH ?? 'ffmpeg' }: PlaySoundOptions = {},
): Promise<PlaySoundResult> {
  await entersState(connection, VoiceConnectionStatus.Ready, 10_000).catch(() => {
    throw new Error("La connexion vocale n'est pas prête");
  });

  const player = getPlayer(connection);
  const ffmpeg = spawnFfmpeg(source, Math.min(Math.max(volume, 0), 2), ffmpegPath);
  // FFmpeg produit directement de l'Ogg Opus : pas besoin d'encodeur Opus côté Node
  const resource = createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus });

  return new Promise<PlaySoundResult>((resolve, reject) => {
    let stderr = '';
    let settled = false;

    const settle = (result: PlaySoundResult | Error) => {
      if (settled) return;
      settled = true;
      player.off('stateChange', onStateChange);
      player.off('error', onPlayerError);
      if (ffmpeg.exitCode === null) ffmpeg.kill('SIGKILL');
      if (result instanceof Error) reject(result);
      else resolve(result);
    };

    const onStateChange = (oldState: AudioPlayerState, newState: AudioPlayerState) => {
      const wasOurs = oldState.status !== AudioPlayerStatus.Idle && oldState.resource === resource;
      const isOurs = newState.status !== AudioPlayerStatus.Idle && newState.resource === resource;
      if (!wasOurs || isOurs) return;
      // Remplacé par un autre son (le lecteur joue autre chose) ou arrêté volontairement
      const stopped = newState.status !== AudioPlayerStatus.Idle || interrupted.has(resource);
      settle(stopped ? 'stopped' : 'finished');
    };

    const onPlayerError = (error: Error & { resource?: unknown }) => {
      if (error.resource === resource) settle(error);
    };

    ffmpeg.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    ffmpeg.on('error', (error: NodeJS.ErrnoException) => {
      settle(
        error.code === 'ENOENT'
          ? new Error(
              `FFmpeg introuvable (${ffmpegPath}). Installe-le (brew install ffmpeg, apt-get install ffmpeg) ou définis FFMPEG_PATH.`,
            )
          : error,
      );
    });
    ffmpeg.on('close', (code) => {
      // Code non nul sans que nous ayons tué le processus : fichier illisible, URL invalide…
      if (code !== null && code !== 0) {
        settle(new Error(`FFmpeg a échoué (code ${code}) : ${stderr.trim() || 'erreur inconnue'}`));
      }
    });

    player.on('stateChange', onStateChange);
    player.on('error', onPlayerError);
    player.play(resource);
  });
}

/** Arrête le son en cours sur cette connexion. Renvoie false si rien n'était joué. */
export function stopSound(connection: VoiceConnection): boolean {
  const player = players.get(connection);
  return player ? interrupt(player) : false;
}

function spawnFfmpeg(
  source: SoundSource,
  volume: number,
  ffmpegPath: string,
): ChildProcessByStdio<Writable, Readable, Readable> {
  const isPath = typeof source === 'string';
  const isUrl = isPath && /^https?:\/\//i.test(source);

  // FFmpeg sait lire bien d'autres protocoles (fichiers arbitraires via concat, etc.) :
  // on limite à ce qui est attendu pour chaque type de source.
  const protocols = isUrl ? 'http,https,tcp,tls,crypto' : isPath ? 'file' : 'pipe';

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-protocol_whitelist',
    protocols,
    ...(isUrl ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5'] : []),
    '-i',
    isPath ? source : 'pipe:0',
    '-vn', // ignore la vidéo éventuelle
    '-af',
    `volume=${volume}`,
    '-c:a',
    'libopus',
    '-b:a',
    '128k',
    '-ar',
    '48000',
    '-ac',
    '2',
    '-f',
    'ogg',
    'pipe:1',
  ];

  const ffmpeg = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'] });
  // FFmpeg peut fermer son entrée avant d'avoir tout lu (erreur, arrêt) : pas une erreur pour nous
  ffmpeg.stdin.on('error', () => {});

  if (Buffer.isBuffer(source)) ffmpeg.stdin.end(source);
  else if (!isPath) source.pipe(ffmpeg.stdin);
  else ffmpeg.stdin.end();

  return ffmpeg;
}
