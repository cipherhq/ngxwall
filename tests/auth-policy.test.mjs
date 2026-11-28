import test from 'node:test';
import assert from 'node:assert/strict';
import { canAccess } from '../lib/auth/access-policy.mjs';

const valid = () => ({ identity: { id: 'a', email: 'A@example.com', provider: 'google-verified-session' }, allowlist: { user_id: 'a', email: 'a@example.com', role: 'member', status: 'active', access_epoch: 'v1' }, session: { user_id: 'a', access_epoch: 'v1', expires_at: '2030-01-01T00:00:00Z', revoked_at: null }, entitlement: { plan_id: 'founder' }, flag: { enabled: true }, now: Date.parse('2029-01-01T00:00:00Z') });
test('a verified Google allowlisted member with a current session can enter', () => assert.equal(canAccess(valid()), true));
test('denies revoked, missing, expired, cross-user and unsupported identities', () => {
  const cases = [
    { allowlist: null }, { allowlist: { ...valid().allowlist, status: 'revoked' } },
    { allowlist: { ...valid().allowlist, email: 'other@example.com' } },
    { identity: { ...valid().identity, provider: 'email' } },
    { session: null }, { session: { ...valid().session, access_epoch: 'stale' } }, { session: { ...valid().session, user_id: 'other' } },
    { session: { ...valid().session, revoked_at: '2028-01-01T00:00:00Z' } },
    { session: { ...valid().session, expires_at: '2029-01-01T00:00:00Z' } },
    { session: { ...valid().session, expires_at: 'invalid' } },
    { entitlement: null }, { flag: null }, { flag: { enabled: false } },
  ];
  for (const change of cases) assert.equal(canAccess({ ...valid(), ...change }), false, JSON.stringify(change));
});
