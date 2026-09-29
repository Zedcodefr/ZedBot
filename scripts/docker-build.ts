// Construit l'image Docker d'un bot : pnpm docker:build <bot> [--tag <image>] [--platform <plateforme>] [--push] [--no-ffmpeg]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    tag: { type: 'string', short: 't' },
    platform: { type: 'string' },
    push: { type: 'boolean', default: false },
    'no-ffmpeg': { type: 'boolean', default: false },
  },
});

const bot = positionals[0];
const root = join(import.meta.dirname, '..');

if (!bot) {
  console.error(`Usage : pnpm docker:build <bot> [--tag <image>] [--platform linux/amd64] [--push] [--no-ffmpeg]
  --tag       nom de l'image (par défaut : zedboard/<bot>:latest)
  --platform  architecture cible, ex. linux/amd64 pour un serveur x86 depuis un Mac Apple Silicon
  --push      pousse l'image vers le registre après le build
  --no-ffmpeg n'installe pas FFmpeg (image plus légère, pour un bot qui ne joue pas de son)`);
  process.exit(1);
}
if (!existsSync(join(root, 'apps', bot, 'package.json'))) {
  console.error(`Bot introuvable : apps/${bot}`);
  process.exit(1);
}

// Même version de pnpm que le monorepo (champ packageManager)
const { packageManager } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const pnpmVersion = String(packageManager).replace(/^pnpm@/, '');

const tag = values.tag ?? `zedboard/${bot}:latest`;
const args = [
  'build',
  '--build-arg',
  `BOT=${bot}`,
  '--build-arg',
  `PNPM_VERSION=${pnpmVersion}`,
  '--build-arg',
  `FFMPEG=${!values['no-ffmpeg']}`,
  '--tag',
  tag,
];
if (values.platform) args.push('--platform', values.platform);
if (values.push) args.push('--push');
args.push(root);

console.log(`> docker ${args.join(' ')}\n`);
const result = spawnSync('docker', args, { stdio: 'inherit' });
if (result.error) {
  console.error(`Impossible de lancer docker : ${result.error.message}`);
  process.exit(1);
}
if (result.status !== 0) process.exit(result.status ?? 1);

console.log(`
Image construite : ${tag}
  Déployer les commandes : docker run --rm --env-file apps/${bot}/.env ${tag} node src/deploy-commands.ts
  Lancer le bot          : docker run -d --name ${bot} --restart unless-stopped --env-file apps/${bot}/.env -v ${bot}-data:/data ${tag}`);
