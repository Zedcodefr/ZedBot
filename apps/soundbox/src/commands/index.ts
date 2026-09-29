import {
  createConfigCommand,
  defaultConfigSettings,
  ping,
  voiceCommands,
} from '@zedboard/commands';
import { intervalSetting, soundChannelSetting } from '../config.ts';
import random from './random.ts';
import sounds from './sounds.ts';

const config = createConfigCommand([
  ...defaultConfigSettings,
  soundChannelSetting,
  intervalSetting,
]);

// Commandes partagées (@zedboard/commands) + commandes propres à ce bot (fichiers de ce dossier)
export const commands = [config, ping, ...voiceCommands, random, sounds];
