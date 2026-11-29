import {
  createConfigCommand,
  defaultConfigSettings,
  ping,
  voiceCommands,
} from '@zedboard/commands';
import { intervalSetting, soundChannelSetting } from '../config.ts';
import listen from './listen.ts';
import random from './random.ts';
import sounds from './sounds.ts';
import trigger from './trigger.ts';

const config = createConfigCommand([
  ...defaultConfigSettings,
  soundChannelSetting,
  intervalSetting,
]);

// Commandes partagées (@zedboard/commands) + commandes propres à ce bot (fichiers de ce dossier)
export const commands = [config, ping, ...voiceCommands, random, sounds, listen, trigger];
