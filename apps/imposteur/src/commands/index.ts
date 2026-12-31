import { config, ping } from '@zedboard/commands';
import { games } from '../controller.ts';
import { createImposteurCommand } from './imposteur.ts';

// Commandes partagées (@zedboard/commands) + commandes propres à ce bot (fichiers de ce dossier)
export const commands = [config, ping, createImposteurCommand(games)];
