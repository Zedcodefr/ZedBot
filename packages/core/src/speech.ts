import {
  type AudioReceiveStream,
  EndBehaviorType,
  type VoiceConnection,
  VoiceConnectionStatus,
} from '@discordjs/voice';
import OpusScript from 'opusscript';

/** Fréquence attendue par le serveur Vosk : le décodeur Opus sort directement en 16 kHz mono. */
const SAMPLE_RATE = 16_000;
/** Taille des morceaux envoyés à Vosk : 100 ms de PCM 16 bits (5 paquets Discord de 20 ms). */
const CHUNK_BYTES = (SAMPLE_RATE * 2) / 10;
/** Au-delà (~1 min d'audio), on cesse de mettre en attente pendant la connexion à Vosk. */
const MAX_QUEUE = 600;
/** Délai maximal pour recevoir le résultat final après la fin d'une prise de parole. */
const FINAL_TIMEOUT_MS = 5_000;
/** Une même erreur (serveur Vosk injoignable…) n'est signalée qu'une fois par minute. */
const ERROR_THROTTLE_MS = 60_000;

export interface SpeechEvent {
  /** Membre qui parle. */
  userId: string;
  /** Texte reconnu, en minuscules, sans ponctuation (format Vosk). */
  text: string;
  /**
   * `false` : hypothèse en cours, qui peut encore changer (arrive en continu pendant que la personne parle).
   * `true` : phrase terminée, texte définitif.
   */
  final: boolean;
}

export interface ListenOptions {
  /** URL WebSocket du serveur Vosk, ex. `ws://vosk:2700`. */
  voskUrl: string;
  /** Appelé à chaque texte reconnu (hypothèses et phrases terminées). */
  onSpeech(event: SpeechEvent): void;
  /** Appelé en cas d'erreur (au plus une fois par minute). */
  onError?(error: Error): void;
  /** Personnes à ne pas écouter (ex. les autres bots). */
  ignoreUser?(userId: string): boolean;
  /** Silence qui termine une prise de parole, en ms. Par défaut : 800. */
  silenceMs?: number;
}

interface Session {
  streams: Map<string, AudioReceiveStream>;
  onStart(userId: string): void;
  onDestroyed(): void;
  /** Le bot était en sourdine avant l'écoute : on l'y remet à l'arrêt. */
  wasDeaf: boolean;
}

// Une session d'écoute par connexion : elle s'arrête d'elle-même quand le bot quitte le salon
const sessions = new WeakMap<VoiceConnection, Session>();

/**
 * Écoute le salon vocal de la connexion et transcrit en continu ce que disent les membres,
 * avec un serveur de reconnaissance vocale Vosk (voir docker/vosk).
 * Chaque membre a son propre flux : les paroles simultanées ne se mélangent pas.
 * Le bot sort de sourdine pendant l'écoute. Renvoie false si l'écoute est déjà lancée.
 */
export function startListening(connection: VoiceConnection, options: ListenOptions): boolean {
  if (sessions.has(connection)) return false;

  let lastErrorAt = 0;
  const reportError = (error: Error) => {
    if (Date.now() - lastErrorAt < ERROR_THROTTLE_MS) return;
    lastErrorAt = Date.now();
    options.onError?.(error);
  };

  const session: Session = {
    streams: new Map(),
    wasDeaf: connection.joinConfig.selfDeaf,
    onStart(userId) {
      if (session.streams.has(userId) || options.ignoreUser?.(userId)) return;
      listenUser(connection, session, userId, options, reportError);
    },
    onDestroyed: () => stopListening(connection),
  };
  sessions.set(connection, session);
  connection.receiver.speaking.on('start', session.onStart);
  connection.once(VoiceConnectionStatus.Destroyed, session.onDestroyed);

  // En sourdine, Discord n'envoie aucun son au bot
  if (session.wasDeaf) setSelfDeaf(connection, false);
  return true;
}

/** Arrête l'écoute. Renvoie false si elle n'était pas lancée. */
export function stopListening(connection: VoiceConnection): boolean {
  const session = sessions.get(connection);
  if (!session) return false;

  sessions.delete(connection);
  connection.receiver.speaking.off('start', session.onStart);
  connection.off(VoiceConnectionStatus.Destroyed, session.onDestroyed);
  for (const stream of session.streams.values()) stream.destroy();
  if (session.wasDeaf) setSelfDeaf(connection, true);
  return true;
}

/** L'écoute est lancée sur cette connexion. */
export const isListening = (connection: VoiceConnection) => sessions.has(connection);

function setSelfDeaf(connection: VoiceConnection, selfDeaf: boolean) {
  if (connection.state.status === VoiceConnectionStatus.Destroyed) return;
  const { channelId, selfMute } = connection.joinConfig;
  connection.rejoin({ channelId, selfDeaf, selfMute });
}

/** Transcrit une prise de parole d'un membre, jusqu'à ce qu'il se taise. */
function listenUser(
  connection: VoiceConnection,
  session: Session,
  userId: string,
  options: ListenOptions,
  reportError: (error: Error) => void,
) {
  const stream = connection.receiver.subscribe(userId, {
    end: { behavior: EndBehaviorType.AfterSilence, duration: options.silenceMs ?? 800 },
  });
  session.streams.set(userId, stream);

  const decoder = new OpusScript(SAMPLE_RATE, 1);
  const vosk = openVosk(options.voskUrl, ({ text, final }) =>
    options.onSpeech({ userId, text, final }),
  );
  vosk.onError = reportError;

  let pending: Buffer[] = [];
  let pendingBytes = 0;
  const flush = () => {
    if (pendingBytes === 0) return;
    vosk.write(Buffer.concat(pending));
    pending = [];
    pendingBytes = 0;
  };

  stream.on('data', (packet: Buffer) => {
    let pcm: Buffer;
    try {
      pcm = decoder.decode(packet);
    } catch {
      return; // paquet corrompu ou perdu : on l'ignore
    }
    pending.push(pcm);
    pendingBytes += pcm.length;
    if (pendingBytes >= CHUNK_BYTES) flush();
  });

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    flush();
    vosk.end();
    decoder.delete();
    if (session.streams.get(userId) === stream) session.streams.delete(userId);
  };
  stream.once('end', finish);
  stream.once('close', finish);
  stream.on('error', (error) => {
    reportError(error);
    finish();
  });
}

interface VoskStream {
  write(pcm: Buffer): void;
  /** Termine la phrase : Vosk renvoie le résultat final puis ferme la connexion. */
  end(): void;
  onError?: (error: Error) => void;
}

/** Une connexion WebSocket au serveur Vosk par prise de parole. */
function openVosk(
  url: string,
  onResult: (result: { text: string; final: boolean }) => void,
): VoskStream {
  const socket = new WebSocket(url);
  const queue: (string | Buffer)[] = [JSON.stringify({ config: { sample_rate: SAMPLE_RATE } })];
  let lastPartial = '';
  let closeTimer: NodeJS.Timeout | undefined;

  const send = (data: string | Buffer) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(data);
    else if (socket.readyState === WebSocket.CONNECTING && queue.length < MAX_QUEUE) {
      queue.push(data);
    }
  };

  const vosk: VoskStream = {
    write: send,
    end() {
      // Le serveur attend exactement ce texte (avec les espaces) pour terminer
      send('{"eof" : 1}');
      closeTimer = setTimeout(() => socket.close(), FINAL_TIMEOUT_MS);
    },
  };

  socket.addEventListener('open', () => {
    for (const data of queue) socket.send(data);
    queue.length = 0;
  });

  socket.addEventListener('message', (event) => {
    if (typeof event.data !== 'string') return;
    let result: { text?: string; partial?: string };
    try {
      result = JSON.parse(event.data);
    } catch {
      return;
    }
    if (result.text !== undefined) {
      // Phrase terminée (pause détectée par Vosk, ou fin de la prise de parole)
      lastPartial = '';
      if (result.text) onResult({ text: result.text, final: true });
    } else if (result.partial && result.partial !== lastPartial) {
      lastPartial = result.partial;
      onResult({ text: result.partial, final: false });
    }
  });

  socket.addEventListener('error', () => {
    vosk.onError?.(new Error(`Serveur de reconnaissance vocale injoignable (${url})`));
  });
  socket.addEventListener('close', () => clearTimeout(closeTimer));

  return vosk;
}
