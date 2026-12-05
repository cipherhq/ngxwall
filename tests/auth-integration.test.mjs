// Integration tests execute the actual server route/action modules against an
// in-memory Supabase boundary. Live Google OAuth remains a separate E2E gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';
import { canAccess } from '../lib/auth/access-policy.mjs';
import { normalizeMemberEmail } from '../lib/auth/validation.mjs';
import { isOAuthSession, verifyGoogleProof, verifyGoogleOnlySettings } from '../lib/auth/google-proof.mjs';

function loadModule(path, dependencies) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const exports = {};
  const require = name => { if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`); return dependencies[name]; };
  runInNewContext(`(function (exports, require) { ${compiled}\n})`, { URL, Date, crypto: webcrypto, Error, console, process: { env: { SUPABASE_URL: 'https://supabase.example.test', SUPABASE_PUBLISHABLE_KEY: 'test-key' } } })(exports, require);
  return exports;
}

test('Google sign-in asks the user to select an account and retains the private callback', async () => {
  let request;
  const route = loadModule('app/auth/signin/route.ts', {
    'next/server': { NextResponse: { redirect: (url, status) => ({ url: String(url), status }) } },
    '@/lib/auth/supabase': {
      appOrigin: () => 'https://ngxwall.vercel.app',
      authClient: async () => ({ auth: { signInWithOAuth: async input => {
        request = input;
        return { data: { url: 'https://accounts.google.com/example' }, error: null };
      } } }),
    },
  });
  const response = await route.POST();
  assert.equal(request.provider, 'google');
  assert.equal(request.options.redirectTo, 'https://ngxwall.vercel.app/auth/callback');
  assert.equal(request.options.queryParams.prompt, 'select_account');
  assert.equal(response.status, 303);
});

function fixture({ allowed = true, role = 'owner', googleSub = 'google-123', linkedSub = 'google-123', emailVerified = true, oauth = true, googleOnly = true, disableSignup = true, createError = false, failTable = '', failPermitDelete = false, failUserDelete = false, replacePermitBeforeCleanup = false, activationAmbiguous = false, permitLookupError = false, alertThrows = false } = {}) {
  const userId = '11111111-1111-4111-8111-111111111111';
  const sessionId = '22222222-2222-4222-8222-222222222222';
  const user = { id: userId, email: 'owner@example.com', app_metadata: { provider: 'google' }, user_metadata: { full_name: 'Owner' }, identities: [{ provider: 'google', user_id: userId, identity_data: { sub: linkedSub } }] };
  const rows = {
    app_allowlist: allowed ? [{ user_id: userId, email: user.email, role, status: 'active', access_epoch: 'epoch-1' }] : [],
    app_sessions: [], app_entitlements: [{ user_id: userId, plan_id: 'founder' }],
    app_feature_flags: [{ plan_id: 'founder', feature: 'app_access', enabled: true }], app_signup_permits: [],
  };
  let signedOut = false, revalidated = false;
  const events = [];
  const alerts = [];
  const admin = {
    auth: { admin: {
      createUser: async ({ email }) => {
        events.push('createUser');
        if (!rows.app_signup_permits.some(row => row.email === email)) throw new Error('permit missing');
        if (createError) return { data: { user: null }, error: new Error('create failed') };
        // The Auth trigger consumes a new user's permit transactionally.
        rows.app_signup_permits.splice(rows.app_signup_permits.findIndex(row => row.email === email), 1);
        return { data: { user: { id: '33333333-3333-4333-8333-333333333333', email } }, error: null };
      },
      deleteUser: async id => { events.push('deleteUser'); if (failUserDelete) return { error: new Error('failed') }; for (const table of Object.values(rows)) { const index = table.findIndex(row => row.user_id === id); if (index !== -1) table.splice(index, 1); } return { error: null }; },
    } },
    from(name) {
      const table = rows[name];
      let matches = () => true, patch = null, deleting = false;
      const query = {
        select: () => query,
        eq: (key, value) => { const previous = matches; matches = row => previous(row) && row[key] === value; return query; },
        is: (key, value) => { const previous = matches; matches = row => previous(row) && (row[key] ?? null) === value; return query; },
        maybeSingle: async () => { const row = table.find(matches); if (row && patch) Object.assign(row, patch); if (name === 'app_allowlist' && patch?.status === 'active' && activationAmbiguous) return { data: null, error: new Error('response lost') }; if (name === 'app_signup_permits' && permitLookupError) return { data: null, error: new Error('lookup failed') }; return { data: row ?? null, error: null }; },
        insert: async data => { events.push(`insert:${name}`); if (name === failTable || (name === 'app_signup_permits' && table.some(row => row.email === data.email))) return { error: new Error('insert failed') }; table.push({ ...data, ...(name === 'app_sessions' ? { expires_at: '2099-01-01T00:00:00Z', revoked_at: null } : {}) }); return { error: null }; },
        delete: () => { deleting = true; if (name === 'app_signup_permits' && replacePermitBeforeCleanup) table.splice(0, table.length, { email: 'friend@example.com', operation_id: 'other-operation' }); return query; },
        update: data => { patch = data; return query; },
        then: (resolve, reject) => { if (deleting) { events.push(`delete:${name}`); if (name === 'app_signup_permits' && failPermitDelete) return Promise.resolve({ error: new Error('delete failed') }).then(resolve, reject); for (let i = table.length - 1; i >= 0; i--) if (matches(table[i])) table.splice(i, 1); } else for (const row of table.filter(matches)) Object.assign(row, patch); return Promise.resolve({ error: null }).then(resolve, reject); },
      };
      return query;
    },
  };
  const auth = { auth: {
    exchangeCodeForSession: async code => code === 'valid' ? { data: { user, session: { provider_token: 'test-google-token' } }, error: null } : { data: {}, error: new Error('invalid code') },
    getUser: async () => ({ data: { user }, error: null }),
    getClaims: async () => ({ data: { claims: { session_id: sessionId, amr: [{ method: oauth ? 'oauth' : 'password' }] } }, error: null }),
    signOut: async () => { signedOut = true; },
  } };
  const proof = {
    isOAuthSession,
    verifyGoogleProof: (token, identity) => verifyGoogleProof(token, identity, async (url, options) => {
      assert.equal(url, 'https://openidconnect.googleapis.com/v1/userinfo');
      assert.equal(options.headers.Authorization, 'Bearer test-google-token');
      return { ok: true, json: async () => ({ sub: googleSub, email: user.email, email_verified: emailVerified }) };
    }),
    verifyGoogleOnlySettings: (url, key) => verifyGoogleOnlySettings(url, key, async (endpoint, options) => {
      assert.equal(String(endpoint), 'https://supabase.example.test/auth/v1/settings');
      assert.equal(options.headers.apikey, 'test-key');
      return { ok: true, json: async () => ({ disable_signup: disableSignup, external: { google: true, github: !googleOnly } }) };
    }),
  };
  const dependencies = {
    'next/server': { NextResponse: { redirect: (url, status) => ({ url: String(url), status: status ?? 307 }) } },
    'next/cache': { revalidatePath: () => { revalidated = true; } },
    'next/navigation': { redirect: path => { throw new Error(`redirect:${path}`); } },
    'server-only': {},
    '@/lib/alerts': { emitAlert: async alert => { alerts.push(alert); if (alertThrows) throw new Error('unavailable'); return true; } },
    '@/lib/auth/supabase': { authClient: async () => auth, adminClient: () => admin, appOrigin: () => 'https://ngxwall.vercel.app' },
    './supabase': { authClient: async () => auth, adminClient: () => admin },
    './access-policy.mjs': { canAccess },
    './google-proof.mjs': proof,
    '@/lib/auth/google-proof.mjs': proof,
    '@/lib/auth/validation.mjs': { normalizeMemberEmail },
  };
  const session = loadModule('lib/auth/session.ts', dependencies);
  dependencies['@/lib/auth/session'] = session;
  return { rows, events, alerts, session, userId, sessionId, dependencies, get signedOut() { return signedOut; }, get revalidated() { return revalidated; } };
}

async function callback(f, code = 'valid') {
  const route = loadModule('app/auth/callback/route.ts', f.dependencies);
  return route.GET({ nextUrl: new URL(`https://ngxwall.vercel.app/auth/callback?code=${code}`) });
}

test('callback establishes an allowlisted session and rejects and signs out an unknown identity', async () => {
  const authorized = fixture();
  const result = await callback(authorized);
  assert.equal(result.url, 'https://ngxwall.vercel.app/');
  assert.equal(authorized.rows.app_sessions.length, 1);
  assert.equal((await authorized.session.currentUser()).id, authorized.userId);
  const unknown = fixture({ allowed: false });
  const denied = await callback(unknown);
  assert.equal(denied.url, 'https://ngxwall.vercel.app/login?error=denied');
  assert.equal(unknown.signedOut, true);
  assert.equal(unknown.rows.app_sessions.length, 0);
  assert.equal(unknown.alerts.length, 0);
  assert.equal(authorized.alerts.length, 0);
});

test('active-account proof anomaly creates a privacy-safe alert and still signs out', async () => {
 const f=fixture({linkedSub:'different-google-sub'});const denied=await callback(f);
 assert.match(denied.url,/error=denied/);assert.equal(f.signedOut,true);assert.equal(f.rows.app_sessions.length,0);
 assert.equal(f.alerts.length,1);assert.equal(f.alerts[0].kind,'auth_anomaly');
 const text=JSON.stringify(f.alerts[0]);assert.doesNotMatch(text,/owner@example|google-123|different-google-sub|test-google-token/);
 const ordinary=fixture();await callback(ordinary,'bad-code');assert.equal(ordinary.alerts.length,0);
 const unavailable=fixture({linkedSub:'other',alertThrows:true});await callback(unavailable);assert.equal(unavailable.signedOut,true);assert.equal(unavailable.rows.app_sessions.length,0);
});

test('owner can add and revoke a member; revocation invalidates existing tracked sessions after restore', async () => {
  const f = fixture(); await callback(f);
  const actions = loadModule('app/users/actions.ts', f.dependencies);
  const add = new FormData(); add.set('email', 'Friend@example.com');
  await actions.addMember(add);
  assert.ok(f.events.indexOf('insert:app_signup_permits') < f.events.indexOf('createUser'));
  assert.equal(f.rows.app_signup_permits.length, 0);
  const member = f.rows.app_allowlist.find(row => row.role === 'member');
  assert.equal(member.email, 'friend@example.com');
  assert.equal(f.rows.app_entitlements.some(row => row.user_id === member.user_id), true);
  f.rows.app_sessions.push({ session_id: 'friend-session', user_id: member.user_id, access_epoch: 'old', revoked_at: null });
  const change = new FormData(); change.set('user_id', member.user_id); change.set('status', 'revoked');
  await actions.changeMemberStatus(change);
  assert.equal(member.status, 'revoked');
  assert.notEqual(member.access_epoch, 'old');
  assert.ok(f.rows.app_sessions.find(row => row.user_id === member.user_id).revoked_at);
  change.set('status', 'active'); await actions.changeMemberStatus(change);
  assert.equal(member.status, 'active');
  assert.ok(f.rows.app_sessions.find(row => row.user_id === member.user_id).revoked_at);
  assert.equal(f.revalidated, true);
});

test('signup setting does not affect Google authorization', async () => {
  for (const disableSignup of [true, false]) {
    const f = fixture({ disableSignup });
    assert.equal((await callback(f)).url, 'https://ngxwall.vercel.app/');
    assert.ok(await f.session.currentUser());
  }
});

test('provisioning fails closed on duplicates and cleans only its own permit', async () => {
  const f = fixture(); await callback(f);
  const actions = loadModule('app/users/actions.ts', f.dependencies);
  const add = new FormData(); add.set('email', 'friend@example.com');
  f.rows.app_signup_permits.push({ email: 'friend@example.com', operation_id: 'existing' });
  await assert.rejects(actions.addMember(add), /cleanup/);
  assert.equal(f.rows.app_signup_permits[0].operation_id, 'existing');
  assert.equal(f.events.includes('createUser'), false);
  f.rows.app_signup_permits.length = 0;
  const outcomes = await Promise.allSettled([actions.addMember(add), actions.addMember(add)]);
  assert.equal(outcomes.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(f.rows.app_signup_permits.length, 0);
  assert.equal(f.events.filter(event => event === 'createUser').length, 1);
});

test('cleanup cannot delete a newer permit for the same email', async () => {
  const f = fixture({ replacePermitBeforeCleanup: true }); await callback(f);
  const actions = loadModule('app/users/actions.ts', f.dependencies);
  const add = new FormData(); add.set('email', 'friend@example.com');
  await actions.addMember(add);
  assert.equal(f.rows.app_signup_permits.length, 1);
  assert.equal(f.rows.app_signup_permits[0].operation_id, 'other-operation');
});

test('failed provisioning cleans permits and only deletes confirmed created users', async () => {
  for (const config of [{ createError: true }, { failTable: 'app_allowlist' }, { failTable: 'app_entitlements' }]) {
    const f = fixture(config); await callback(f);
    const actions = loadModule('app/users/actions.ts', f.dependencies);
    const add = new FormData(); add.set('email', 'friend@example.com');
    await assert.rejects(actions.addMember(add), /Unable to add/);
    assert.equal(f.rows.app_signup_permits.length, 0);
    assert.equal(f.events.includes('deleteUser'), !config.createError);
    assert.equal(f.rows.app_allowlist.some(row => row.email === 'friend@example.com'), false);
  }
});

test('cleanup failures are surfaced for operator inspection', async () => {
  for (const config of [{ createError: true, failPermitDelete: true }, { failTable: 'app_entitlements', failUserDelete: true }]) {
    const f = fixture(config); await callback(f);
    const actions = loadModule('app/users/actions.ts', f.dependencies);
    const add = new FormData(); add.set('email', 'friend@example.com');
    await assert.rejects(actions.addMember(add), /Check signup permit cleanup/);
  }
});

test('member access fails closed while a provisioning permit exists or lookup fails', async () => {
  const f = fixture({ role: 'member' }); await callback(f);
  assert.ok(await f.session.currentUser());
  f.rows.app_signup_permits.push({ email: 'owner@example.com', operation_id: 'pending' });
  assert.equal(await f.session.currentUser(), null);
  const broken = fixture({ role: 'member', permitLookupError: true }); await callback(broken);
  assert.equal(await broken.session.currentUser(), null);
});

test('ambiguous activation and failed deletion retain the durable fence', async () => {
  const f = fixture({ activationAmbiguous: true, failUserDelete: true }); await callback(f);
  const actions = loadModule('app/users/actions.ts', f.dependencies);
  const add = new FormData(); add.set('email', 'friend@example.com');
  await assert.rejects(actions.addMember(add), /Check signup permit cleanup/);
  const member = f.rows.app_allowlist.find(row => row.email === 'friend@example.com');
  assert.equal(member.status, 'active'); // activation committed, response lost
  assert.ok(f.rows.app_entitlements.find(row => row.user_id === member.user_id));
  assert.ok(f.rows.app_signup_permits.find(row => row.email === member.email));
});

test('member cannot invoke owner actions, and owner cannot be revoked', async () => {
  const member = fixture({ role: 'member' }); await callback(member);
  const actions = loadModule('app/users/actions.ts', member.dependencies);
  const add = new FormData(); add.set('email', 'friend@example.com');
  await assert.rejects(actions.addMember(add), /redirect:\//);
  const owner = fixture(); await callback(owner);
  const ownerActions = loadModule('app/users/actions.ts', owner.dependencies);
  const change = new FormData(); change.set('user_id', owner.userId); change.set('status', 'revoked');
  await assert.rejects(ownerActions.changeMemberStatus(change), /Unable to update/);
  assert.equal(owner.rows.app_allowlist[0].status, 'active');
});

test('expired and signed-out sessions cannot access protected resources', async () => {
  const expired = fixture(); await callback(expired);
  expired.rows.app_sessions[0].expires_at = '2000-01-01T00:00:00Z';
  assert.equal(await expired.session.currentUser(), null);
  const signedOut = fixture(); await callback(signedOut);
  const route = loadModule('app/auth/signout/route.ts', signedOut.dependencies);
  const response = await route.POST();
  assert.equal(response.status, 303);
  assert.equal(response.url, 'https://ngxwall.vercel.app/login');
  assert.ok(signedOut.rows.app_sessions[0].revoked_at);
  assert.equal(signedOut.signedOut, true);
  assert.equal(await signedOut.session.currentUser(), null);
});

test('security headers apply to all app paths including auth', async () => {
  const config = loadModule('next.config.ts', {}).default;
  const rules = await config.headers();
  const rule = rules.find(item => item.source === '/:path*');
  assert.ok(rule);
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key.toLowerCase(), value]));
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin');
  assert.match(headers['permissions-policy'], /camera=\(\)/);
});


test('callback rejects linked identity mismatch, unverified Google email, non-OAuth auth and unsafe provider settings', async () => {
  for (const config of [{ linkedSub: 'attacker-subject' }, { emailVerified: false }, { oauth: false }, { googleOnly: false }]) {
    const f = fixture(config);
    const response = await callback(f);
    assert.equal(response.url, 'https://ngxwall.vercel.app/login?error=denied');
    assert.equal(f.signedOut, true);
    assert.equal(f.rows.app_sessions.length, 0);
  }
});
