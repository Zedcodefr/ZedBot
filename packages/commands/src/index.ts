// Commandes génériques, réutilisables par n'importe quel bot.
// Un bot les importe individuellement : import { ping, join } from '@zedboard/commands';
import config from './config.ts';
import join from './join.ts';
import leave from './leave.ts';
import ping from './ping.ts';
import play from './play.ts';
import stop from './stop.ts';

export {
  botChannelSetting,
  type ChannelSetting,
  type ConfigSetting,
  createConfigCommand,
  defaultConfigSettings,
  prefixSetting,
  type StringConfigKey,
  type TextSetting,
} from './config.ts';
export { config, join, leave, ping, play, stop };

/** /join, /leave, /play et /stop. Nécessitent l'intent GuildVoiceStates (et FFmpeg pour /play). */
export const voiceCommands = [join, leave, play, stop];
