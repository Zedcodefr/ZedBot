// Crée un nouveau bot à partir de apps/example-bot : pnpm new-bot <nom>

import { existsSync } from 'node:fs';
import { cp, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

const name = process.argv[2];
if (!name || !/^[a-z0-9][a-z0-9-]*$/.test(name)) {
  console.error('Usage : pnpm new-bot <nom>  (minuscules, chiffres et tirets)');
  process.exit(1);
}

const root = join(import.meta.dirname, '..');
const template = join(root, 'apps', 'example-bot');
const target = join(root, 'apps', name);

if (existsSync(target)) {
  console.error(`apps/${name} existe déjà.`);
  process.exit(1);
}

const excluded = new Set(['node_modules', '.env', '.turbo']);
await cp(template, target, { recursive: true, filter: (src) => !excluded.has(basename(src)) });

for (const [file, from, to] of [
  ['package.json', '@zedboard/example-bot', `@zedboard/${name}`],
  ['src/index.ts', "name: 'example-bot'", `name: '${name}'`],
] as const) {
  const path = join(target, file);
  await writeFile(path, (await readFile(path, 'utf8')).replace(from, to));
}

console.log(`Bot créé dans apps/${name}.
Étapes suivantes :
  pnpm install
  cp apps/${name}/.env.example apps/${name}/.env   # puis renseigne le token
  pnpm --filter @zedboard/${name} deploy
  pnpm --filter @zedboard/${name} dev`);
