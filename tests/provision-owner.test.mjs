import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ensureOwner } from '../lib/auth/provision-owner.mjs';

function fixture({ orphan = false, foreign = false, failInsert = false } = {}) {
  const db = { owner: null, entitlement: null, user: orphan ? { id: 'owner-id', email: 'owner@example.com', email_confirmed_at: 'now', app_metadata: { ngxwall_owner_seed: !foreign } } : null, failInsert };
  const admin = {
    auth: { admin: {
      async createUser(value) { if (db.user) return { data: {}, error: new Error('duplicate') }; db.user = { id: 'owner-id', email: value.email, email_confirmed_at: 'now', app_metadata: value.app_metadata }; return { data: { user: db.user }, error: null }; },
      async listUsers() { return { data: { users: db.user ? [db.user] : [] }, error: null }; },
    } },
    from(table) { return {
      select() { return { eq() { return { async maybeSingle() { return { data: table === 'app_allowlist' ? db.owner : db.entitlement, error: null }; } }; } }; },
      async insert(value) { if (db.failInsert) { db.failInsert = false; return { error: new Error('interrupted') }; } db.owner = value; return { error: null }; },
      async upsert(value) { db.entitlement ??= { plan_id: value.plan_id }; return { error: null }; },
    }; },
  };
  return { db, admin };
}

test('bootstraps only the configured owner and is idempotent', async () => {
  const { db, admin } = fixture();
  await ensureOwner(admin, ' OWNER@example.com ');
  await ensureOwner(admin, 'owner@example.com');
  assert.equal(db.owner.email, 'owner@example.com');
  assert.equal(db.owner.role, 'owner');
  assert.equal(db.entitlement.plan_id, 'founder');
  await assert.rejects(ensureOwner(admin, 'different@example.com'));
});

test('recovers interrupted bootstrap but refuses unrelated accounts', async () => {
  const { admin, db } = fixture({ failInsert: true });
  await assert.rejects(ensureOwner(admin, 'owner@example.com'));
  assert.equal(db.owner, null);
  await ensureOwner(admin, 'owner@example.com');
  assert.equal(db.owner.user_id, 'owner-id');
  await assert.rejects(ensureOwner(fixture({ orphan: true, foreign: true }).admin, 'owner@example.com'));
  await assert.rejects(ensureOwner(admin, 'invalid'));
});
