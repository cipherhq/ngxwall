import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import * as policy from '../lib/portfolio/policy.mjs';
const valid='77000000-0000-4000-8000-000000000001';
const secret='private-owner@example.test ZENITHBANK 123456.78';
function fixture(){
 const calls=[],alerts=[],logs=[];let mode='ok',alertMode='ok',authorized=true,error={code:'XX000',message:secret};
 const deps={
  'server-only':{},'./policy.mjs':policy,
  '@/lib/auth/session':{requireUser:async()=>{if(!authorized)throw Error('Sign in required');return{id:'actual-server-user'};}},
  '@/lib/auth/supabase':{adminClient:()=>({rpc:async(name,args)=>{calls.push({name,args});if(mode==='transport')throw Error(secret);if(mode==='rpc')return{data:null,error};if(mode==='malformed')return{data:secret,error:null};if(mode==='missing')return undefined;return{data:valid,error:null};}})},
  '@/lib/alerts':{emitAlert:async event=>{alerts.push(event);if(alertMode==='throw')throw Error(secret);return alertMode!=='fail';}},
 };
 const source=ts.transpileModule(readFileSync(new URL('../lib/portfolio/admin.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const out={};runInNewContext(`(function(exports,require){${source}\n})`,{console:{error:message=>logs.push(message)},Date,Intl,Set,BigInt})(out,name=>{if(!(name in deps))throw Error('Unexpected import '+name);return deps[name];});
 return{api:out,calls,alerts,logs,setMode:m=>mode=m,setError:e=>{mode='rpc';error=e;},setAlertMode:m=>alertMode=m,unauthorized:()=>authorized=false};
}
const cash={amount:'10.01',asOf:'2026-01-01',expectedRevision:null};
test('private tracking writes use the live actor and validate before RPC without operational alerts',async()=>{
 const f=fixture();assert.equal(await f.api.saveCash(cash),valid);assert.equal(f.calls[0].args.p_actor,'actual-server-user');assert.equal(f.calls[0].name,'portfolio_save_revision');
 await assert.rejects(f.api.saveCash({...cash,amount:'-1'}),/Exact bounded/);assert.equal(f.calls.length,1);assert.equal(f.alerts.length,0);assert.equal(f.logs.length,0);
 f.unauthorized();await assert.rejects(f.api.saveCash(cash),/Sign in required/);assert.equal(f.calls.length,1);assert.equal(f.alerts.length,0);
});
test('expected validation, stale-form and missing-prerequisite SQL failures remain quiet',async()=>{
 for(const message of['Invalid portfolio input','Invalid holding','Invalid cash','Invalid goal','Stale holding revision','Stale cash revision','Stale goal revision','Stale snapshot revision','Current session valuation prerequisites unavailable']){
  const f=fixture();f.setError({code:'P0001',message});await assert.rejects(f.api.saveCash(cash),/Portfolio update could not be recorded/);assert.equal(f.alerts.length,0,message);assert.equal(f.logs.length,0,message);
 }
});
test('transport, unexpected RPC, history-bound and malformed UUID failures emit only redacted operational alerts',async()=>{
 for(const mode of['transport','unexpected-rpc','bounded','malformed','missing']){
  const f=fixture();if(mode==='unexpected-rpc')f.setError({code:'XX000',message:secret});else if(mode==='bounded')f.setError({code:'P0001',message:'Complete private history exceeds safe bound '+secret});else f.setMode(mode);
  await assert.rejects(f.api.saveCash(cash),/Portfolio update could not be recorded/);
  assert.equal(f.alerts.length,1,mode);assert.equal(f.alerts[0].kind,'job_failed');assert.deepEqual(f.logs,['Private tracking write failed']);assert.doesNotMatch(JSON.stringify({alerts:f.alerts,logs:f.logs}),/private-owner|ZENITHBANK|123456|actual-server-user|Complete private history/);
 }
});
test('capture UUID failures alert, while expected capture prerequisites stay quiet and actor remains server-derived',async()=>{
 const f=fixture();f.setMode('malformed');await assert.rejects(f.api.captureGoalValue({expectedGoalRevision:valid,expectedSnapshotRevision:null}),/Current value could not be recorded/);assert.equal(f.calls[0].name,'portfolio_capture_goal');assert.equal(f.calls[0].args.p_actor,'actual-server-user');assert.equal(f.alerts.length,1);
 const expected=fixture();expected.setError({code:'P0001',message:'Current session valuation prerequisites unavailable'});await assert.rejects(expected.api.captureGoalValue({expectedGoalRevision:valid,expectedSnapshotRevision:null}),/Current value could not be recorded/);assert.equal(expected.alerts.length,0);assert.equal(expected.logs.length,0);
});
test('failed or throwing alert persistence retains a constant fallback log without private error details',async()=>{
 for(const mode of['fail','throw']){const f=fixture();f.setMode('transport');f.setAlertMode(mode);await assert.rejects(f.api.saveCash(cash),/Portfolio update could not be recorded/);assert.deepEqual(f.logs,['Private tracking write failed','Private tracking alert persistence unavailable']);assert.doesNotMatch(JSON.stringify({alerts:f.alerts,logs:f.logs}),/private-owner|ZENITHBANK|123456/);}
});
