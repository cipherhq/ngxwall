import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createHash} from 'node:crypto';
import ts from 'typescript';
import * as index from '../lib/market/publication-index.mjs';
import {officialSummaryUrl} from '../lib/market/official-parser.mjs';
function load(path,deps){const js=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};runInNewContext(`(function(exports,require){${js}\n})`,{Buffer,console:{error(){}}})(exports,n=>{assert.ok(n in deps,`unexpected dependency ${n}`);return deps[n];});return exports;}
class Deferred extends Error {code='ngx_deferred';}
function fixture(){
 const state={enabled:true,policy:true,refreshed:false,indexClaim:true,published:false,status:200,admit:true,allow:true,recovery:false,resume:null,positive:false,consumed:false,imports:[],events:[],rpcs:[],alerts:[],failure:null,finish:true};
 const check={trade_date:'2026-12-01',slot:'21:00',token:'index-lease'},claim={trade_date:'2026-12-01',slot:'16:30',token:'price-lease',recovery:false};
 const db={from(table){const q={select(){return q;},eq(){return q;},async maybeSingle(){return {error:null,data:table==='market_publication_settings'?{enabled:state.enabled}:null};}};return q;},async rpc(name,args){state.rpcs.push([name,args]);
  if(name==='market_claim_publication_check')return {data:state.indexClaim?[check]:[],error:null};
  if(name==='market_begin_publication_check')return {data:'source-permit',error:null};
  if(name==='market_admit_ngx_request'){state.events.push('CAS');return {data:state.admit?'source-permit':null,error:null};}
  if(name==='market_finish_publication_check'){state.events.push('receipt');if(!args.p_error){assert.equal(createHash('sha256').update(Buffer.from(args.p_body,'base64')).digest('hex'),args.p_sha);state.positive=index.publicationListing(new Uint8Array(Buffer.from(args.p_body,'base64')),(check.late_target??check.trade_date)).published;}return {data:state.finish,error:null};}
  if(name==='market_end_ngx_request'){state.events.push('release');return {data:true,error:null};}
  if(name==='market_claim_daily_continuation')return {data:state.resume?[state.resume]:[],error:null};
  if(name==='market_claim_published_import'){if(!state.positive||state.consumed)return {data:[],error:null};state.consumed=true;return {data:[{...claim,slot:state.recovery?'dec1-recovery':claim.slot,recovery:state.recovery}],error:null};}
  if(name==='market_finish_scheduler_slot'||name==='market_finish_scheduler_slot_diagnosed')return {data:true,error:null};throw Error('Unexpected RPC '+name);
 }};
 const run=load('lib/market/publication-runner.ts',{'server-only':{},'node:crypto':{createHash},'@/lib/auth/supabase':{adminClient:()=>db},'./ngx-policy':{ensureNgxPolicy:async()=>({ready:state.policy,refreshed:state.refreshed}),authorizeNgxUrl:async(p,u)=>{assert.equal(p,'source-permit');assert.equal(u,index.NGX_PUBLICATION_INDEX_URL);state.events.push('policy');return state.allow;}},'./request-permit':{recordNgxSourceResponse:async error=>state.events.push(error.code||'source-failure')},'./publication-index.mjs':{...index,fetchPublicationIndex:async opts=>index.fetchPublicationIndex({...opts,fetcher:async(u,o)=>{
  state.events.push('fetch');assert.equal(u,index.NGX_PUBLICATION_INDEX_URL);assert.equal(o.redirect,'error');const rows=state.rows??(state.published?[{Title:'DAILY SUMMARY FOR 01-12-2026',EncodedAbsUrl:officialSummaryUrl('2026-12-01'),Expiry_Date:null}]:[]);return new Response(JSON.stringify({d:{results:rows}}),{status:state.status,headers:{'Content-Type':'application/json'}});
 }})}});
 const call=async(kind,...args)=>{state.imports.push([kind,...args]);if(state.failure)throw state.failure;return 146;};
 const resume=load('lib/market/daily-continuation.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'./official':{NgxDeferredError:Deferred,importOfficialEod:(...args)=>call('price-only',...args)},'@/lib/market-strip/ngx-bundle':{importDailyBundle:(...args)=>call('bundle',...args)},'@/lib/alerts':{emitAlert:async a=>{state.alerts.push(a);}},'./official-parser.mjs':{officialSummaryUrl},'./failure-diagnostic.mjs':{ngxFailureDiagnostic:()=>({category:'unknown',httpStatus:null}),ngxFailureStage:()=> 'unknown'}});
 return {state,check,run:run.runPublicationCheck,resume:resume.resumeDailyNgx};
}
test('absent official listing stores its actual response but never dispatches the price importer',async()=>{
 const f=fixture();assert.equal(await f.run(),true);assert.equal(await f.resume(),false);assert.deepEqual(f.state.imports,[]);assert.deepEqual(f.state.events,['policy','CAS','fetch','receipt','release']);
});
test('published final listing delegates frozen current-claim values automatically without owner browser; duplicate continuation cannot allocate again',async()=>{
 const f=fixture();f.state.published=true;assert.equal(await f.run(),true);assert.equal(await f.resume(),true);assert.deepEqual(f.state.imports,[['bundle','2026-12-01','16:30','price-lease',true]]);assert.equal(await f.resume(),false);assert.equal(f.state.imports.length,1);
});
test('fixed Dec1 recovery and its cached/necessary-shares continuation always use price-only adapter, never coverpage bundle',async()=>{
 const f=fixture();f.state.published=true;f.state.recovery=true;await f.run();assert.equal(await f.resume(),true);f.state.resume={trade_date:'2026-12-01',slot:'dec1-recovery',token:'rotated-lease'};assert.equal(await f.resume(),true);assert.deepEqual(f.state.imports,[['price-only','2026-12-01','dec1-recovery','price-lease',false,false,true,undefined],['price-only','2026-12-01','dec1-recovery','rotated-lease',false,false,true,undefined]]);
});
test('source denial/admission/policy/disabled/no-slot conditions cannot silently request or publish PDF work',async()=>{
 for(const change of[{enabled:false},{policy:false},{refreshed:true},{indexClaim:false},{admit:false},{allow:false}]){const f=fixture();Object.assign(f.state,change);assert.equal(await f.run(),false);assert.equal(f.state.events.includes('fetch'),false);assert.equal(await f.resume(),false);assert.equal(f.state.imports.length,0);}
});
test('actual HTTP404 saves finite failure and releases source permit, without a hidden retry or price claim',async()=>{
 const f=fixture();f.state.status=404;await assert.rejects(f.run(),/Publication check unavailable/);assert.equal(f.state.events.filter(x=>x==='fetch').length,1);const receipt=f.state.rpcs.find(([n,a])=>n==='market_finish_publication_check'&&a.p_error);assert.equal(receipt[1].p_error,'source_http');assert.equal(f.state.events.at(-1),'release');assert.equal(await f.resume(),false);
});
test('failed receipt cannot publish a successful check; deferred price work retains current claim without failed completion',async()=>{
 const f=fixture();f.state.published=true;f.state.finish=false;await assert.rejects(f.run());assert.equal(f.state.events.at(-1),'release');
 const g=fixture();g.state.published=true;await g.run();g.state.failure=new Deferred('paced');assert.equal(await g.resume(),true);assert.equal(g.state.rpcs.some(([n])=>n==='market_finish_scheduler_slot'),false);
});

test('closed-day index validates the missing trading date and records invalid target listing',async()=>{
 const f=fixture();f.check.trade_date='2026-12-05';f.check.late_target='2026-12-04';f.state.rows=[{Title:'DAILY SUMMARY FOR 04-12-2026',EncodedAbsUrl:officialSummaryUrl('2026-12-03'),Expiry_Date:null}];await assert.rejects(f.run(),/Publication check unavailable/);const failure=f.state.rpcs.find(([n,a])=>n==='market_finish_publication_check'&&a.p_error);assert.equal(failure[1].p_error,'invalid_listing');assert.equal(f.state.events.filter(x=>x==='fetch').length,1);
});

test('target-valid listing is not rejected for an unrelated closed-day conflict',async()=>{
 const f=fixture();f.check.trade_date='2026-12-05';f.check.late_target='2026-12-04';f.state.rows=[{Title:'DAILY SUMMARY FOR 04-12-2026',EncodedAbsUrl:officialSummaryUrl('2026-12-04'),Expiry_Date:null},{Title:'DAILY SUMMARY FOR 05-12-2026',EncodedAbsUrl:officialSummaryUrl('2026-12-03'),Expiry_Date:null}];assert.equal(await f.run(),true);assert.equal(f.state.positive,true);assert.equal(f.state.events.filter(x=>x==='fetch').length,1);
});
test('weekend 401 and 403 responses trigger the existing source-denial stop callback',async()=>{
 for(const status of [401,403]){const f=fixture();f.check.trade_date='2026-12-05';f.check.late_target='2026-12-04';f.state.status=status;await assert.rejects(f.run(),/Publication check unavailable/);assert.equal(f.state.events.filter(x=>x==='fetch').length,1);assert.ok(f.state.events.includes('ngx_source_denied'));const failure=f.state.rpcs.find(([n,a])=>n==='market_finish_publication_check'&&a.p_error);assert.equal(failure[1].p_error,'source_denied');assert.equal(f.state.events.at(-1),'release');}
});
