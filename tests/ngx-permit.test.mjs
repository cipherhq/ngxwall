import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

test('outbound work holds a permit until completion and fails closed',async()=>{
 let allow=true,releaseOk=true,releases=0,work=0,policy={ready:true,refreshed:false};
 const deps={'./dec1-evening.mjs':{dec1EveningSource:(date,slot)=>date==='2026-12-01'&&slot==='dec1-recovery'},'server-only':{},'./ngx-policy':{ensureNgxPolicy:async()=>policy},'@/lib/auth/supabase':{adminClient:()=>({async rpc(name,params){
  if(name==='market_begin_ngx_request') { assert.equal(params.p_trade_date,'2026-11-27');assert.equal(params.p_slot,'16:30');assert.equal(params.p_lease_token,'lease');return {data:allow?'permitted':null,error:null}; }
  assert.equal(name,'market_end_ngx_request');assert.equal(params.p_token,'permitted');releases++;return {data:releaseOk,error:null};
 }})}};
 const source=readFileSync(new URL('../lib/market/request-permit.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exp={};runInNewContext(`(function(exports,require){${compiled}})`,{Error})(exp,n=>deps[n]);
 const invoke=work=>exp.withNgxRequestPermit('2026-11-27','16:30','lease',work);
 policy={ready:false,refreshed:false};await assert.rejects(invoke(async()=>{work++}),/policy unavailable/);assert.equal(work,0);assert.equal(releases,0);
 policy={ready:true,refreshed:true};await assert.rejects(invoke(async()=>{work++}),/not admitted/);assert.equal(work,0);assert.equal(releases,0);
 policy={ready:true,refreshed:false};
 allow=false;await assert.rejects(invoke(async()=>{work++}),/disabled/);assert.equal(work,0);
 allow=true;assert.equal(await invoke(async token=>{assert.equal(token,'permitted');work++;return 'done'}),'done');assert.equal(releases,1);
 await assert.rejects(invoke(async()=>{throw Error('fetch failed')}),/fetch failed/);assert.equal(releases,2);
 releaseOk=false;await assert.rejects(invoke(async()=>{work++}),/release failed/);assert.equal(releases,3);
});

test('the scheduler and outbound fetch keep the approved duration bounds',()=>{
 const route=readFileSync(new URL('../app/api/internal/ngx-eod/route.ts',import.meta.url),'utf8');
 const download=readFileSync(new URL('../lib/market/download.mjs',import.meta.url),'utf8');
 assert.match(route,/export const maxDuration\s*=\s*60\s*;/);
 assert.match(download,/AbortSignal\.timeout\(30000\)/);
});

test('fixed recovery identity never starts a fresh policy fetch even after its window',async()=>{const flags=[],deps={'server-only':{},'./dec1-evening.mjs':{dec1EveningSource:(date,slot)=>date==='2026-12-01'&&slot==='dec1-recovery'},'./ngx-policy':{ensureNgxPolicy:async allow=>{flags.push(allow);return{ready:false,refreshed:false}}},'@/lib/auth/supabase':{adminClient:()=>({})}};const source=readFileSync(new URL('../lib/market/request-permit.ts',import.meta.url),'utf8'),compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exp={};runInNewContext(`(function(exports,require){${compiled}})`,{Error})(exp,n=>deps[n]);await assert.rejects(exp.withNgxRequestPermit('2026-12-01','dec1-recovery','token',async()=>{}),/policy unavailable/);assert.deepEqual(flags,[false]);});
