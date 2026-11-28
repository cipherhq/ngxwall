import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const script = resolve('scripts/vercel-ignore-build.mjs');
test('preview skip is restricted to verified docs-only changes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ngxwall-ignore-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString().trim();
  const run = (env) => spawnSync(process.execPath, [script], { cwd: dir, env: { ...process.env, ...env } }).status;
  try {
    git('init'); git('config', 'user.email', 'test@example.test'); git('config', 'user.name', 'Test');
    writeFileSync(join(dir, 'app.js'), 'app'); git('add', '.'); git('commit', '-m', 'base');
    const base = git('rev-parse', 'HEAD');
    mkdirSync(join(dir, 'design')); writeFileSync(join(dir, 'design', 'mock.html'), 'mock');
    git('add', '.'); git('commit', '-m', 'docs');
    assert.equal(run({ VERCEL_ENV: 'preview', VERCEL_GIT_PREVIOUS_SHA: base }), 0);
    assert.equal(run({ VERCEL_ENV: 'production', VERCEL_GIT_PREVIOUS_SHA: base }), 1);
    assert.equal(run({ VERCEL_ENV: 'preview', VERCEL_GIT_PREVIOUS_SHA: '' }), 1);
    writeFileSync(join(dir, 'app.js'), 'changed'); git('add', '.'); git('commit', '-m', 'app');
    assert.equal(run({ VERCEL_ENV: 'preview', VERCEL_GIT_PREVIOUS_SHA: base }), 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
