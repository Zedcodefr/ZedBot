import guildCreate from './guild-create.ts';
import soundReaction from './sound-reaction.ts';
import soundSync from './sound-sync.ts';
import soundUpload from './sound-upload.ts';

export const events = [guildCreate, soundUpload, soundReaction, soundSync];
