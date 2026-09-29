import { config, ping, voiceCommands } from '@zedboard/commands';

// Commandes partagées (@zedboard/commands) + commandes propres à ce bot (fichiers de ce dossier)
export const commands = [config, ping, ...voiceCommands];
