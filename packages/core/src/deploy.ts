import { REST, Routes } from 'discord.js';
import type { Command } from './command.ts';

export interface DeployOptions {
  token: string;
  clientId: string;
  /** Si défini, déploie sur ce serveur uniquement ; sinon déploiement global (jusqu'à 1h de propagation). */
  guildId?: string | undefined;
  commands: Command[];
}

/** Enregistre les slash commands auprès de Discord (remplace l'ensemble existant). */
export async function deployCommands({ token, clientId, guildId, commands }: DeployOptions) {
  const rest = new REST().setToken(token);
  const body = commands.map((c) => c.data.toJSON());
  const route = guildId
    ? Routes.applicationGuildCommands(clientId, guildId)
    : Routes.applicationCommands(clientId);

  await rest.put(route, { body });
  console.log(
    `${body.length} commande(s) déployée(s) ${guildId ? `sur le serveur ${guildId}` : 'globalement'}.`,
  );
}
