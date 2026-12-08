import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { eodSlot } from '../lib/market/schedule.mjs';
import { runScheduledImport } from '../lib/market/scheduler-runner.mjs';

test('existing Vercel cron entries reach six approved publication slots; legacy calendar slots remain bounded', async () => {
  const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url)));
  const expected = [
    ['30 15 * * *', '2026-11-27T15:30:00Z', '16:30'],
    ['0 16 * * *', '2026-11-27T16:00:00Z', '17:00'],
    ['0 17-20 * * *', '2026-11-27T17:00:00Z', '18:00'],
  ];
  assert.deepEqual(config.crons, [{path:'/api/internal/ngx-eod',schedule:'0,5,10,15 15 2 12 *'},{path:'/api/internal/ngx-late-history',schedule:'37,52 15 * * *'},{path:'/api/internal/ngx-late-history',schedule:'7,22,37,52 16-19 * * *'},{path:'/api/internal/ngx-late-history',schedule:'7,22 20 * * *'},...expected.map(([schedule]) => ({ path: '/api/internal/ngx-eod', schedule })), {path:'/api/internal/news',schedule:'*/30 * * * *'}, {path:'/api/internal/news/tag',schedule:'5,15,35,45 * * * *'}, {path:'/api/internal/stage5',schedule:'*/15 * * * *'}, {path:'/api/internal/stage5',schedule:'2 17 * * *'},{path:'/api/internal/stage5',schedule:'40 20 * * *'},{path:'/api/internal/ngx-eod',schedule:'*/5 6-14 2 12 *'}]);
  for (const [, instant, slot] of expected) {
    assert.deepEqual(eodSlot(new Date(instant), true), { date: '2026-11-27', slot });
    assert.equal(eodSlot(new Date(instant), false), null);
  }
  assert.deepEqual([17,18,19,20].map(utc=>new Date(`2026-11-27T${utc}:00:00Z`).getUTCHours()+1),[18,19,20,21]);
});

test('cron bearer is independently checked before any job work', async () => {
  const secret = 'a'.repeat(32);
  let touched = 0;
  const params = {
    secret, now: new Date('2026-11-27T15:30:00Z'),
    calendarLookup: async () => { touched++; return true; },
    claim: async () => { touched++; return 'claimed'; },
    run: async () => { touched++; }, complete: async () => { touched++; },
  };
  assert.equal(await runScheduledImport({ ...params, authorization: 'Bearer invalid' }), 401);
  assert.equal(touched, 0);
  assert.equal(await runScheduledImport({ ...params, authorization: null, secret: undefined }), 401);
  assert.equal(await runScheduledImport({ ...params, authorization: 'Bearer short', secret: 'short' }), 401);
  assert.equal(touched, 0);
  assert.equal(await runScheduledImport({ ...params, authorization: `Bearer ${secret}` }), 204);
  assert.equal(touched, 3);
});

test('only explicitly registered scheduler GET routes use the Vercel secret', async () => {
  const proxy = await readFile(new URL('../proxy.ts', import.meta.url), 'utf8');
  const route = await readFile(new URL('../app/api/internal/ngx-eod/route.ts', import.meta.url), 'utf8');
  assert.match(proxy, /request\.method === 'GET' \?/); assert.match(proxy, /'\/api\/internal\/ngx-eod': 'service:ngx-eod'/); assert.match(proxy, /'\/api\/internal\/news': 'service:news'/); assert.match(proxy, /'\/api\/internal\/news\/tag': 'service:news-tag'/);
  assert.match(proxy, /'\/api\/internal\/stage5': 'service:stage5'/);
  assert.match(proxy, /'\/api\/internal\/ngx-late-history': 'service:ngx-late-history'/);
  assert.match(proxy, /isSchedulerAuthorized\(request\.headers\.get\('authorization'\), process\.env\.CRON_SECRET\)/);
  assert.match(route, /export async function GET\(request:NextRequest\)/);
  assert.match(route, /isSchedulerAuthorized\(request\.headers\.get\('authorization'\),process\.env\.CRON_SECRET\)/);
  assert.doesNotMatch(route, /export async function POST/);
});
