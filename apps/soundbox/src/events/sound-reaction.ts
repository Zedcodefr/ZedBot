import { defineEvent } from '@zedboard/core';
import { Events } from 'discord.js';
import { canDeleteSound } from '../sounds/library.ts';
import { soundStore } from '../sounds/store.ts';

export const DELETE_EMOJI = '❌';

/**
 * Réaction ❌ sur un message de /sounds (ou sur le message d'origine d'un son) :
 * supprime le son, si la personne en est l'auteur ou peut gérer les messages.
 * Fonctionne aussi sur les anciens messages, grâce aux partials (voir index.ts).
 */
export default defineEvent({
  name: Events.MessageReactionAdd,
  async execute(ctx, reaction, user) {
    if (user.bot || user.id === ctx.client.user?.id || reaction.emoji.name !== DELETE_EMOJI) return;
    const guild = reaction.message.guild;
    if (!guild) return;

    const store = soundStore();
    const sounds = store.findByMessage(reaction.message.id);
    if (sounds.length === 0) return;

    // Message hors cache (antérieur au démarrage) : son auteur n'est connu qu'après fetch
    const message = reaction.message.partial
      ? await reaction.message.fetch().catch(() => null)
      : reaction.message;
    if (!message) return;

    const deleted: string[] = [];
    for (const sound of sounds) {
      if (!(await canDeleteSound(sound, user.id, guild))) continue;
      await store.remove(sound);
      deleted.push(`#${sound.id} ${sound.name}`);
      ctx.logger.info(`Son #${sound.id} (${sound.name}) supprimé sur ${guild.name} par ${user.id}`);
    }

    if (deleted.length === 0) {
      // Pas le droit : on retire sa réaction (nécessite « Gérer les messages », sinon tant pis)
      await reaction.users.remove(user.id).catch(() => {});
      return;
    }

    const text = `🗑️ ~~${deleted.join(', ')}~~ supprimé par <@${user.id}>.`;
    if (message.author?.id === ctx.client.user?.id) {
      // Message de la liste : on le remplace par la confirmation
      await message.edit({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
      await reaction.users.remove(ctx.client.user?.id).catch(() => {});
    } else {
      await message.reply({ content: text, allowedMentions: { parse: [] } }).catch(() => {});
    }
  },
});
