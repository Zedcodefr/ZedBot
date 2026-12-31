import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

// loadEnv quitte le processus en cas d'erreur : env.ts est donc chargé dans un processus à part
function runEnv(vars: Record<string, string>) {
  return spawnSync(process.execPath, [join(import.meta.dirname, 'env.ts')], {
    env: { DISCORD_TOKEN: 'token', DISCORD_CLIENT_ID: 'client', ...vars },
    encoding: 'utf8',
  });
}

test('accepte un environnement complet', () => {
  const { status, stderr } = runEnv({ ANTHROPIC_API_KEY: 'cle' });
  assert.equal(status, 0, stderr);
});

test('refuse de démarrer sans ANTHROPIC_API_KEY et nomme la variable', () => {
  const { status, stderr } = runEnv({});
  assert.equal(status, 1);
  assert.match(stderr, /ANTHROPIC_API_KEY/);
});
