import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';

// Use a disposable Postgres database with the market migration applied and
// standard libpq PG* connection variables. Never pass credentials in argv.
// SCHEDULER_DISPOSABLE_DATABASE=1 node --test tests/scheduler-lease-concurrency.test.mjs
const enabled = process.env.SCHEDULER_DISPOSABLE_DATABASE === '1';
const date = '2025-11-03';
const url = 'https://doclib.ngxgroup.com/synthetic-test.pdf';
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

test('concurrent lease claims and expired-token writes are fenced', { skip: !enabled, timeout: 60000 }, async () => {
  const symbol = `T${randomBytes(6).toString('hex').toUpperCase()}`;
  const payload = JSON.stringify([{ market: 'NGX', currency: 'NGN', symbol, name: 'SYNTHETIC LEASE TEST', sector: null,
    tradeDate: date, close: 12.5, open: null, high: null, low: null, volume: 100, changePct: null, marketCap: null }]);
  const invoke = (slot, token) => `select public.market_import_scheduled('${date}','${slot}','${token}'::uuid,'${payload}'::jsonb,'${url}');`;
  // These fixtures are restricted to a deliberately opted-in throwaway DB.
  await sql(`update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';`);
  try {
    const claims = await Promise.all(Array.from({ length: 20 }, () => sql(
      `begin; select public.market_claim_scheduler_slot('${date}','16:30'); select pg_sleep(0.03); commit;`,
    )));
    const claimed = claims.filter(Boolean);
    assert.equal(claimed.length, 1, 'only one concurrent initial claim may succeed');
    const stale = claimed[0];
    assert.match(stale, /^[0-9a-f-]{36}$/);

    await sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval '1 second' where trade_date='${date}' and slot='16:30';`);
    const attempts = await Promise.all(Array.from({ length: 20 }, (_, i) => {
      const slot = i % 2 === 0 ? '16:30' : '17:00';
      return sql(`begin; select public.market_claim_scheduler_slot('${date}','${slot}'); select pg_sleep(0.03); commit;`).then(token => ({ slot, token }));
    }));
    const winners = attempts.filter(x => x.token);
    assert.equal(winners.length, 1, 'only one concurrent reclaim across slots may succeed');
    assert.notEqual(winners[0].token, stale, 'a reclaimed lease must rotate its token');

    // Run the stale import and the valid import at the same time. An old
    // worker must be rejected without writing prices or completion status.
    const [oldResult, newResult] = await Promise.allSettled([
      sql(invoke('16:30', stale)), sql(invoke(winners[0].slot, winners[0].token)),
    ]);
    assert.equal(oldResult.status, 'rejected');
    assert.match(oldResult.reason.message, /Expired scheduler lease/);
    assert.equal(newResult.status, 'fulfilled');
    assert.equal(newResult.value, '1');
    assert.equal(await sql(`select count(*) from public.market_eod_prices where symbol='${symbol}';`), '1');
    assert.equal(await sql(`select count(*) from public.market_import_runs where source_url='${url}' and status='success';`), '1');
    assert.equal(await sql(`select public.market_finish_scheduler_slot('${date}','16:30','${stale}'::uuid,'failed','${url}');`), 'f');
    assert.equal(await sql(`select public.market_claim_scheduler_slot('${date}','18:00');`), '', 'a successful day must not be imported again');
  } finally {
    await sql(`delete from public.market_eod_prices where symbol='${symbol}'; delete from public.market_instruments where symbol='${symbol}'; delete from public.market_import_runs where source_url='${url}'; delete from public.market_scheduler_claims where trade_date='${date}';`);
  }
});

test('lease expiry during an in-flight transaction prevents its price commit', { skip: !enabled, timeout: 60000 }, async () => {
  const tradeDate = '2025-11-04';
  const symbol = `T${randomBytes(6).toString('hex').toUpperCase()}`;
  const payload = JSON.stringify([{ market: 'NGX', currency: 'NGN', symbol, name: 'SYNTHETIC EXPIRY TEST', sector: null,
    tradeDate, close: 8.5, open: null, high: null, low: null, volume: 0, changePct: null, marketCap: null }]);
  await sql(`update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';`);
  try {
    const stale = await sql(`select public.market_claim_scheduler_slot('${tradeDate}','16:30');`);
    assert.match(stale, /^[0-9a-f-]{36}$/);
    await sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()+interval '1 second' where trade_date='${tradeDate}' and slot='16:30';`);
    // The old worker holds the lease row while it waits past expiry. A retry
    // races it; the old transaction must not commit its market writes.
    const oldWorker = sql(`begin; select 1 from public.market_scheduler_claims where trade_date='${tradeDate}' and slot='16:30' for update; select pg_sleep(2); select public.market_import_scheduled('${tradeDate}','16:30','${stale}'::uuid,'${payload}'::jsonb,'${url}'); commit;`);
    const retryWorker = new Promise(resolve => setTimeout(resolve, 1200)).then(() => sql(`select public.market_claim_scheduler_slot('${tradeDate}','17:00');`));
    const [oldResult, retryResult] = await Promise.allSettled([oldWorker, retryWorker]);
    assert.equal(oldResult.status, 'rejected');
    assert.match(oldResult.reason.message, /Expired scheduler lease/);
    assert.equal(retryResult.status, 'fulfilled');
    assert.match(retryResult.value, /^[0-9a-f-]{36}$/);
    assert.equal(await sql(`select count(*) from public.market_eod_prices where symbol='${symbol}';`), '0');
    assert.equal(await sql(`select count(*) from public.market_import_runs where source_url='${url}' and status='success';`), '0');
  } finally {
    await sql(`delete from public.market_eod_prices where symbol='${symbol}'; delete from public.market_instruments where symbol='${symbol}'; delete from public.market_import_runs where source_url='${url}'; delete from public.market_scheduler_claims where trade_date='${tradeDate}';`);
  }
});

test('failed duplicate slots are suppressed and at most three leases are issued', { skip: !enabled, timeout: 60000 }, async () => {
  const failedDate = '2025-11-05', expiredDate = '2025-11-06';
  try {
    const token = await sql(`select public.market_claim_scheduler_slot('${failedDate}','16:30');`);
    assert.match(token, /^[0-9a-f-]{36}$/);
    assert.equal(await sql(`select public.market_finish_scheduler_slot('${failedDate}','16:30','${token}'::uuid,'failed','${url}');`), 't');
    assert.equal(await sql(`select public.market_claim_scheduler_slot('${failedDate}','16:30');`), '');
    assert.match(await sql(`select public.market_claim_scheduler_slot('${failedDate}','17:00');`), /^[0-9a-f-]{36}$/);

    for (let attempt = 0; attempt < 3; attempt++) {
      const slot=['16:30','17:00','18:00'][attempt];
      const lease = await sql(`select public.market_claim_scheduler_slot('${expiredDate}','${slot}');`);
      assert.match(lease, /^[0-9a-f-]{36}$/);
      await sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval '1 second' where trade_date='${expiredDate}' and slot='${slot}';`);
      assert.equal(await sql(`select public.market_claim_scheduler_slot('${expiredDate}','${slot}');`), '', 'expired same-slot duplicate is blocked');
    }
    assert.equal(await sql(`select public.market_claim_scheduler_slot('${expiredDate}','17:00');`), '');
    assert.equal(await sql(`select sum(attempt_count) from public.market_scheduler_claims where trade_date='${expiredDate}';`), '3');
  } finally {
    await sql(`delete from public.market_import_runs where source_url='${url}'; delete from public.market_scheduler_claims where trade_date in ('${failedDate}','${expiredDate}');`);
  }
});

test('stopping collection fences retry claims across transactions', { skip: !enabled, timeout: 60000 }, async () => {
  const tradeDate = '2025-11-07';
  try {
    await sql(`update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';`);
    const first=await sql(`select public.market_claim_scheduler_slot('${tradeDate}','16:30');`);
    assert.match(first,/^[0-9a-f-]{36}$/);
    await sql(`select public.market_finish_scheduler_slot('${tradeDate}','16:30','${first}'::uuid,'failed','${url}');`);
    // Hold the stop transaction's exclusive flag lock while a retry races it.
    const stop=sql(`begin; update public.market_feature_flags set enabled=false where name='ngx_collection_enabled'; select pg_sleep(1); commit;`);
    const retry=new Promise(resolve=>setTimeout(resolve,250)).then(()=>sql(`select public.market_claim_scheduler_slot('${tradeDate}','17:00');`));
    const [stopped,claim]=await Promise.all([stop,retry]);
    assert.equal(stopped,'');assert.equal(claim,'');
    assert.equal(await sql(`select count(*) from public.market_scheduler_claims where trade_date='${tradeDate}' and slot='17:00';`),'0');
    assert.equal(await sql(`select public.market_claim_scheduler_slot('${tradeDate}','18:00');`),'');
  } finally {
    await sql(`delete from public.market_import_runs where source_url='${url}'; delete from public.market_scheduler_claims where trade_date='${tradeDate}'; update public.market_feature_flags set enabled=false where name='ngx_collection_enabled';`);
  }
});
