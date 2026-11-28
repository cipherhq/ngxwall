import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const script = resolve('scripts/vercel-ignore-build.mjs');
function run(environment, branch) {
  const env = { ...process.env };
  delete env.VERCEL_ENV;
  delete env.VERCEL_GIT_COMMIT_REF;
  if (environment !== undefined) env.VERCEL_ENV = environment;
  if (branch !== undefined) env.VERCEL_GIT_COMMIT_REF = branch;
  return spawnSync(process.execPath, [script], { env, encoding: 'utf8' });
}

test('non-main branch preview builds are skipped', () => {
  const result = run('preview', 'stage/1-foundation');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Skipping non-main preview/);
});

test('production and main builds proceed', () => {
  assert.equal(run('production', 'main').status, 1);
  assert.equal(run('production', 'release').status, 1);
  assert.equal(run('preview', 'main').status, 1);
});

test('unknown deployment context fails open to a build', () => {
  assert.equal(run('preview', undefined).status, 1);
  assert.equal(run(undefined, undefined).status, 1);
  assert.equal(run('development', 'feature').status, 1);
});
