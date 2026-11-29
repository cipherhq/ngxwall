import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

// Run only against a disposable Postgres database with the migration applied.
// Use standard libpq PG* environment variables; never put credentials in argv.
// Example: RATE_LIMIT_DISPOSABLE_DATABASE=1 node --test tests/rate-limit-concurrency.test.mjs
const enabled = process.env.RATE_LIMIT_DISPOSABLE_DATABASE === '1';

function sql(query) {
  return new Promise((resolve, reject) => {
    const proc = spawn('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'], {
      env: process.env, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    proc.stdout.setEncoding('utf8'); proc.stderr.setEncoding('utf8');
    proc.stdout.on('data', chunk => { out += chunk; });
    proc.stderr.on('data', chunk => { err += chunk; });
    proc.on('error', reject);
    proc.on('close', code => code === 0 ? resolve(out.trim()) : reject(new Error(`psql exited ${code}: ${err}`)));
    proc.stdin.end(query);
  });
}

test('concurrent transactions cannot exceed rolling auth and write limits', { skip: !enabled, timeout: 60000 }, async () => {
  const ip = randomBytes(32).toString('hex');
  const user = randomBytes(32).toString('hex');
  try {
    // Keeping each transaction open after the RPC forces contention on the
    // subject lock instead of merely testing a succession of quick requests.
    const auth = await Promise.all(Array.from({ length: 20 }, () => sql(
      `begin; select case when allowed then 'allowed' else 'limited' end from public.app_check_rate_limit('${ip}',null,false,false,false,true,false); select pg_sleep(0.05); commit;`,
    )));
    assert.equal(auth.filter(value => value === 'allowed').length, 10);
    assert.equal(auth.filter(value => value === 'limited').length, 10);

    const writes = await Promise.all(Array.from({ length: 40 }, () => sql(
      `begin; select case when allowed then 'allowed' else 'limited' end from public.app_check_rate_limit('${ip}','${user}',false,false,false,false,true); select pg_sleep(0.05); commit;`,
    )));
    assert.equal(writes.filter(value => value === 'allowed').length, 30);
    assert.equal(writes.filter(value => value === 'limited').length, 10);
  } finally {
    // The random test identities are created by this test alone. Run only on
    // the explicitly opted-in disposable database, never a production DB.
    await sql(`delete from public.app_rate_limit_buckets where subject_hash in ('${ip}','${user}');`);
  }
});
