import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMemberEmail, deploymentOrigin } from '../lib/auth/validation.mjs';

test('member addresses accept and normalize ordinary email while rejecting malformed input', () => {
  assert.equal(normalizeMemberEmail('  Friend.Name+tag@Example.COM '), 'friend.name+tag@example.com');
  for (const invalid of [null, '', 'name@example', 'a b@example.com', 'a@@example.com', 'a@example.com\nother']) assert.equal(normalizeMemberEmail(invalid), null);
});

test('callback origin permits the exact Vercel deployment host and rejects forged origins', () => {
  assert.equal(deploymentOrigin({ VERCEL_ENV: 'preview', NODE_ENV: 'production', VERCEL_URL: 'ngxwall-git-stage-bajides-projects.vercel.app' }), 'https://ngxwall-git-stage-bajides-projects.vercel.app');
  assert.equal(deploymentOrigin({ VERCEL_ENV: 'production', NODE_ENV: 'production', VERCEL_URL: 'ignored.example' }), 'https://ngxwall.vercel.app');
  assert.equal(deploymentOrigin({ NODE_ENV: 'development' }), 'http://localhost:3000');
  for (const host of ['evil.com', 'vercel.app.evil.com', 'https://example.vercel.app', 'example.vercel.app:443', 'example.vercel.app/path', '']) assert.throws(() => deploymentOrigin({ VERCEL_ENV: 'preview', NODE_ENV: 'production', VERCEL_URL: host }));
  assert.throws(() => deploymentOrigin({ VERCEL_ENV: 'preview', NODE_ENV: 'development' }));
});
