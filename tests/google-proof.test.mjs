import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyGoogleProof, isOAuthSession, googleOnlySettings, verifyGoogleOnlySettings } from '../lib/auth/google-proof.mjs';

const user = { id: 'user1', email: 'person@example.com', app_metadata: { provider: 'email', providers: ['email', 'google'] }, identities: [{ provider: 'google', user_id: 'user1', identity_data: { sub: 'google-sub' } }] };
const good = () => Promise.resolve({ ok: true, json: async () => ({ sub: 'google-sub', email: 'person@example.com', email_verified: true }) });
const bad = data => async () => ({ ok: true, json: async () => data });

test('Google token proves current authentication for email-primary linked user', async () => {
  assert.equal(await verifyGoogleProof('token', user, async (url, options) => {
    assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
    assert.equal(options.headers.Authorization, 'Bearer token');
    assert.equal(options.redirect, 'error');
    return good();
  }), true);
  assert.equal(isOAuthSession({ amr: [{ method: 'oauth', timestamp: 1 }] }), true);
  assert.equal(isOAuthSession({ amr: [{ method: 'password', timestamp: 1 }] }), false);
  assert.equal(await verifyGoogleProof('token', user, bad({ sub: 'wrong', email: user.email, email_verified: true })), false);
  assert.equal(await verifyGoogleProof('token', user, bad({ sub: 'google-sub', email: user.email, email_verified: false })), false);
  assert.equal(await verifyGoogleProof('token', user, bad({ sub: 'google-sub', email: 'other@example.com', email_verified: true })), false);
  assert.equal(await verifyGoogleProof('token', { ...user, identities: [] }, good), false);
  assert.equal(await verifyGoogleProof('token', { ...user, identities: [{ ...user.identities[0], user_id: 'other' }] }, good), false);
  assert.equal(await verifyGoogleProof(undefined, user, good), false);
  assert.equal(await verifyGoogleProof('token', user, async () => { throw new Error('unavailable'); }), false);
  assert.equal(await verifyGoogleProof('token', user, async () => ({ ok: false })), false);
});

test('project settings require Google only regardless of the public signup flag', async () => {
  const settings = { disable_signup: true, external: { google: true, github: false, email: true, phone: false, anonymous: false } };
  assert.equal(googleOnlySettings(settings), true);
  assert.equal(googleOnlySettings({ ...settings, disable_signup: false }), true);
  assert.equal(googleOnlySettings({ external: settings.external }), true);
  assert.equal(googleOnlySettings({ ...settings, external: { ...settings.external, github: true } }), false);
  assert.equal(googleOnlySettings({ ...settings, external: { ...settings.external, unknown: null } }), false);
  assert.equal(googleOnlySettings({ ...settings, external: {} }), false);
  assert.equal(await verifyGoogleOnlySettings('https://project.supabase.co', 'key', async () => ({ ok: true, json: async () => settings })), true);
  assert.equal(await verifyGoogleOnlySettings('https://project.supabase.co', 'key', async () => { throw new Error('offline'); }), false);
  assert.equal(await verifyGoogleOnlySettings('http://project.supabase.co', 'key', good), false);
});
