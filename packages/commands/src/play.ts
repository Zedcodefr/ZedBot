import {
  type DownloadOptions,
  defineCommand,
  downloadAttachment,
  downloadUserAttachment,
  joinMemberVoice,
  playSound,
  UserError,
} from '@zedboard/core';
import { SlashCommandBuilder } from 'discord.js';

// Audio et vidéo (la piste audio est extraite) : FFmpeg lit tous les formats courants
const fileOptions: DownloadOptions = { contentTypes: ['audio/', 'video/'] };

export default defineCommand({
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('Joue un fichier audio dans ton salon vocal')
    .addAttachmentOption((o) =>
      o.setName('fichier').setDescription('Fichier audio (mp3, wav, ogg…)').setRequired(true),
    ),
  async execute(interaction, ctx) {
    await interaction.deferReply();
    const file = await downloadUserAttachment(interaction, 'fichier', fileOptions);
    const connection = await joinMemberVoice(interaction);

    await interaction.editReply(`▶️ Lecture de **${file.name}**`);
    const result = await playSound(connection, file.data);
    ctx.logger.debug(`${file.name} : ${result}`);
  },
  async executeMessage(message, _args, ctx) {
    // Un message avec pièce jointe prouve déjà que l'utilisateur peut envoyer des fichiers ici
    const attachment = message.attachments.first();
    if (!attachment) {
      throw new UserError('Joins un fichier audio à ton message.');
    }
    const file = await downloadAttachment(attachment, fileOptions);
    const connection = await joinMemberVoice(message);

    await message.reply(`▶️ Lecture de **${file.name}**`);
    const result = await playSound(connection, file.data);
    ctx.logger.debug(`${file.name} : ${result}`);
  },
});
