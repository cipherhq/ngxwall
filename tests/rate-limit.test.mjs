import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isIP } from 'node:net';
import { createHmac } from 'node:crypto';
import ts from 'typescript';
import { classifyRequest, platformIp, denialBody } from '../lib/rate-limit/policy.mjs';

function load(path, dependencies, globals = {}) {
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const result = {};
  const require = name => { if (!(name in dependencies)) throw new Error(`unexpected dependency ${name}`); return dependencies[name]; };
  runInNewContext(`(function (exports, require) { ${compiled}\n})`, { URL, AbortSignal, console, Date, ...globals })(result, require);
  return result;
}

test('only auth and write requests are limited', () => {
  for(const path of ['/api/search','/screener','/stock/ABC']) {
    const rule=classifyRequest(path,'GET',true); assert.equal(rule.page,false);assert.equal(rule.readApi,false);assert.equal(rule.search,false);assert.equal(rule.auth,false);assert.equal(rule.write,false);
  }
  assert.equal(classifyRequest('/auth/callback','GET').auth,true);
  assert.equal(classifyRequest('/users','POST').write,true);
  assert.deepEqual(denialBody(12),{error:'rate_limited',retry_after:12});
});

test('only Vercel platform literal client IP is accepted; spoofed chains are rejected', () => {
  assert.equal(platformIp(new Headers({ 'x-vercel-forwarded-for':'203.0.113.1', 'x-forwarded-for':'198.51.100.9' }), true, isIP), '203.0.113.1');
  assert.equal(platformIp(new Headers({ 'x-vercel-forwarded-for':'203.0.113.1, 198.51.100.2' }), true, isIP), null);
  assert.equal(platformIp(new Headers({ 'x-forwarded-for':'203.0.113.1' }), true, isIP), null);
  assert.equal(platformIp(new Headers({ 'x-vercel-forwarded-for':'203.0.113.1' }), false, isIP), null);
});

test('RPC transmits keyed hashes, overlapping categories, and rejects invalid replies', async () => {
  const env = { RATE_LIMIT_HASH_SECRET:'x'.repeat(32), SUPABASE_URL:'https://example.supabase.co', SUPABASE_SERVICE_ROLE_KEY:'server-only' };
  let transmitted;
  const mockFetch = async (url, options) => { transmitted = { url:String(url), ...options }; return { ok:true, json:async () => [{ allowed:false, retry_after:45 }] }; };
  const { checkLimits } = load('lib/rate-limit/check.ts', { 'node:crypto':{ createHmac } }, { process:{ env }, fetch:mockFetch });
  const rules = classifyRequest('/auth/callback', 'GET', true);
  const result = await checkLimits('203.0.113.1', null, rules);
  assert.equal(result.status, 'limited'); assert.equal(result.retryAfter, 45);
  const body = JSON.parse(transmitted.body);
  assert.equal(body.p_read_api, false); assert.equal(body.p_auth, true); assert.match(body.p_ip_hash, /^[a-f0-9]{64}$/);
  assert.notEqual(body.p_ip_hash, '203.0.113.1'); assert.equal(transmitted.cache, 'no-store');
  const bad = load('lib/rate-limit/check.ts', { 'node:crypto':{ createHmac } }, { process:{ env }, fetch:async () => ({ ok:true, json:async () => [{ allowed:true, retry_after:3 }] }) });
  assert.equal((await bad.checkLimits('203.0.113.1', null, rules)).status, 'unavailable');
  assert.equal((await checkLimits(null, null, rules)).status, 'unavailable');
  assert.equal((await checkLimits('203.0.113.1', null, classifyRequest('/users','POST'))).status, 'unavailable');
});

test('proxy limits auth and writes and leaves ordinary reads unaffected', async () => {
  let outcome = { status:'limited', retryAfter:17 }, alerts = 0, user = { id:'verified-user' }, seen;
  class ResponseMock { constructor(body, init={}) { this.body=body; Object.assign(this,init); } static next() { const r = new ResponseMock(null,{status:200}); r.cookies={ set() {} }; return r; } static json(body, init) { return new ResponseMock(body, init); } }
  const deps = { '@supabase/ssr':{ createServerClient:() => ({ auth:{ getUser: async () => ({ data:{user}, error:null }) } }) }, 'node:net':{ isIP }, 'next/server':{ NextResponse:ResponseMock }, '@/lib/rate-limit/check':{ checkLimits:async (ip,id,rules) => { seen={ip,id,rules}; return outcome; } }, '@/lib/rate-limit/alert':{ alertOwnerOfProtectionFailure:async () => { alerts++; } }, '@/lib/market/scheduler-auth.mjs':{ isSchedulerAuthorized:(value,secret) => Boolean(secret) && value === `Bearer ${secret}` }, '@/lib/rate-limit/policy.mjs':{ classifyRequest, platformIp, denialBody } };
  const { proxy } = load('proxy.ts', deps, { process:{ env:{ VERCEL:'1', NODE_ENV:'production', SUPABASE_URL:'https://example.test', SUPABASE_PUBLISHABLE_KEY:'public', NGX_SCHEDULER_SECRET:'scheduler-test-secret' } } });
  const req = (path, method='GET') => ({ method, nextUrl:new URL(`https://ngxwall.test${path}`), headers:new Headers({'x-vercel-forwarded-for':'203.0.113.1','x-user-id':'attacker'}), cookies:{getAll:() => [],set(){}} });
  let result = await proxy(req('/auth/callback')); assert.equal(result.status,429); assert.equal(result.headers['Retry-After'],'17');
  result = await proxy(req('/screener')); assert.equal(result.status,200);
  outcome = { status:'allowed' }; result = await proxy(req('/users','POST')); assert.equal(result.status,200); assert.equal(seen.id,'verified-user');
  outcome = { status:'unavailable' }; result = await proxy(req('/screener')); assert.equal(result.status,200);
  result = await proxy(req('/users','POST')); assert.equal(result.status,503);
  result = await proxy(req('/auth/signin','POST')); assert.equal(result.status,503); assert.equal(alerts,2);
  user = null; result = await proxy(req('/users','POST')); assert.equal(result.status,401);
});


test('outage alert uses in-app sink and is throttled per instance', async () => {
  const events = [];
  const { alertOwnerOfProtectionFailure } = load('lib/rate-limit/alert.ts', {'@/lib/alerts':{emitAlert:async event => { events.push(event); return true; }}});
  await alertOwnerOfProtectionFailure(); await alertOwnerOfProtectionFailure();
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'protection_unavailable');
});


test('scheduler GET requires authorization, IP and service write quotas', async () => {
  const calls = []; let decision = {status:'allowed'};
  class ResponseMock { constructor(body, init={}) { this.body=body; Object.assign(this,init); } static next() { const r = new ResponseMock(null,{status:200}); r.cookies={set(){}}; return r; } static json(body,init) { return new ResponseMock(body,init); } }
  const deps = { '@supabase/ssr':{createServerClient:() => ({auth:{getUser:async () => ({data:{user:null},error:null})}})}, 'node:net':{isIP}, 'next/server':{NextResponse:ResponseMock}, '@/lib/rate-limit/check':{checkLimits:async (ip,id,rules) => { calls.push({ip,id,rules}); return decision; }}, '@/lib/rate-limit/alert':{alertOwnerOfProtectionFailure:async () => {}}, '@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:(header,secret) => Boolean(secret) && header === `Bearer ${secret}`}, '@/lib/rate-limit/policy.mjs':{classifyRequest,platformIp,denialBody} };
  const {proxy} = load('proxy.ts', deps, {process:{env:{VERCEL:'1',NODE_ENV:'production',SUPABASE_URL:'https://example.test',SUPABASE_PUBLISHABLE_KEY:'public',CRON_SECRET:'test-secret'}}});
  const req = (path,method='GET',token='') => ({method,nextUrl:new URL(`https://ngxwall.test${path}`),headers:new Headers({'x-vercel-forwarded-for':'203.0.113.1',...(token ? {authorization:token} : {})}),cookies:{getAll:() => [],set(){}}});
  let result = await proxy(req('/api/internal/ngx-eod','GET','Bearer invalid'));
  assert.equal(result.status,401); assert.equal(calls.length,1); assert.equal(calls[0].rules.auth,true); assert.equal(calls[0].rules.write,false);
  calls.length=0; result=await proxy(req('/api/internal/ngx-eod','GET','Bearer test-secret'));
  assert.equal(result.status,200); assert.equal(calls.length,2); assert.equal(calls[0].rules.auth,true); assert.equal(calls[1].id,'service:ngx-eod'); assert.equal(calls[1].rules.write,true);
  calls.length=0; result=await proxy(req('/api/internal/news','GET','Bearer test-secret')); assert.equal(result.status,200); assert.equal(calls.length,2); assert.equal(calls[1].id,'service:news'); assert.equal(calls[1].rules.write,true);
  calls.length=0; result=await proxy(req('/api/internal/news/tag','GET','Bearer test-secret')); assert.equal(result.status,200); assert.equal(calls.length,2); assert.equal(calls[1].id,'service:news-tag');
  calls.length=0; result=await proxy(req('/api/internal/stage5','GET','Bearer test-secret')); assert.equal(result.status,200); assert.equal(calls.length,2); assert.equal(calls[0].rules.auth,true); assert.equal(calls[1].id,'service:stage5'); assert.equal(calls[1].rules.write,true);
  calls.length=0; result=await proxy(req('/api/internal/news/unknown','GET','Bearer test-secret')); assert.equal(result.status,200); assert.equal(calls.length,0);
  calls.length=0; result=await proxy(req('/api/internal/news','GET','Bearer invalid')); assert.equal(result.status,401); assert.equal(calls.length,1);
  calls.length=0; result=await proxy(req('/api/internal/news/refresh','POST','Bearer test-secret')); assert.equal(result.status,401); assert.equal(calls.length,0);
  calls.length=0; result=await proxy(req('/api/internal/ngx-eod/other','POST','Bearer test-secret')); assert.equal(result.status,401); assert.equal(calls.length,0);
  calls.length=0; result=await proxy(req('/api/internal/ngx-eod','POST','Bearer test-secret')); assert.equal(result.status,401); assert.equal(calls.length,0);
  calls.length=0; decision={status:'limited',retryAfter:12}; result=await proxy(req('/api/internal/ngx-eod','GET','Bearer test-secret')); assert.equal(result.status,429); assert.equal(calls.length,1);
  calls.length=0; decision={status:'unavailable'}; result=await proxy(req('/api/internal/ngx-eod','GET','Bearer test-secret')); assert.equal(result.status,503); assert.equal(calls.length,1);
});
