import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {isSchedulerAuthorized} from '../lib/market/scheduler-auth.mjs';
import {runScheduledImport} from '../lib/market/scheduler-runner.mjs';
import {runHistoryStep} from '../lib/market/history-runner.mjs';
import {officialSummaryUrl,officialSharesUrl,summaryReportDate} from '../lib/market/official-parser.mjs';

function load(path,deps,globals={}) {
 const source=readFileSync(new URL('../'+path,import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};
 runInNewContext(`(function(exports,require){${compiled}\n})`,{Error,URL,Uint8Array,Buffer,console:{error(){}},process:{env:{CRON_SECRET:'s'.repeat(32)}},...globals})(exports,name=>{assert.ok(name in deps,`Unexpected dependency: ${name}`);return deps[name];});
 return exports;
}
class ResponseStub {
 constructor(body,options={}){this.body=body;this.status=options.status||200;this.headers=options.headers||{};}
 static json(body,options){return new ResponseStub(body,options);}
 static redirect(url,status){return new ResponseStub(null,{status,headers:{Location:String(url)}});}
}
function routeFixture(owner=false) {
 const state={role:'owner',calls:[],daily:false,historyError:false};
 const deps={
  'next/server':{NextResponse:ResponseStub},
  '@/lib/auth/session':{requireOwner:async()=>{state.calls.push('authorize');if(state.role!=='owner') throw new Error('access_denied');return {id:'owner-id',role:'owner'};}},
  '@/lib/auth/supabase':{appOrigin:()=> 'https://ngxwall.test'},
  '@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized},
  '@/lib/market/daily-continuation':{resumeDailyNgx:async()=>{state.calls.push('daily');return state.daily;}},
  '@/lib/market/history-backfill':{
   startHistoryBackfill:async id=>{state.calls.push(['start',id]);return 'run';},
   resumeHistoryBackfill:async()=>{state.calls.push('history');if(state.historyError)throw Error('private detail');return {status:'advanced'};},
  },
 };
 return {state,route:load(`app/api/internal/ngx-history/${owner?'owner/':''}route.ts`,deps)};
}
function request({body='action=resume',search='',origin='https://ngxwall.test',authorization=`Bearer ${'s'.repeat(32)}`}={}) {
 return {url:'https://ngxwall.test/api/internal/ngx-history/owner',nextUrl:{search},headers:new Headers({origin,authorization}),text:async()=>body};
}
test('owner Start authorizes and freezes only; it cannot start imports or set target dates',async()=>{
 const {state,route}=routeFixture(true);
 assert.equal(route.maxDuration,60);
 const result=await route.POST(request({body:'action=start'}));
 assert.equal(result.status,303);assert.deepEqual(state.calls,['authorize',['start','owner-id']]);
 for(const body of ['action=start&date=2026-01-01','action=resume&url=https://evil.test','action=start&count=60','action=unknown','']) {
  state.calls=[];assert.equal((await route.POST(request({body}))).status,400);assert.deepEqual(state.calls,['authorize']);
 }
 state.calls=[];assert.equal((await route.POST(request({body:'action=start',search:'?date=2026-01-01'}))).status,400);assert.deepEqual(state.calls,['authorize']);
});
test('anonymous/member callers and cross-origin owner cannot invoke operations',async()=>{
 const {state,route}=routeFixture(true);
 for(const role of ['anonymous','member']) {state.role=role;state.calls=[];await assert.rejects(()=>route.POST(request({body:'action=start'})),/access_denied/);assert.deepEqual(state.calls,['authorize']);}
 state.role='owner';state.calls=[];assert.equal((await route.POST(request({origin:'https://evil.test'}))).status,403);assert.deepEqual(state.calls,['authorize']);
});
test('owner Resume prioritizes daily continuation; no inner history dispatch when daily is deferred',async()=>{
 const {state,route}=routeFixture(true);state.daily=true;
 assert.equal((await route.POST(request())).status,303);assert.deepEqual(state.calls,['authorize','daily']);
 state.calls=[];state.daily=false;assert.equal((await route.POST(request())).status,303);assert.deepEqual(state.calls,['authorize','daily','history']);
});
test('trusted GET requires strong secret, rejects caller controls and cannot create a run',async()=>{
 const {state,route}=routeFixture();assert.equal(route.maxDuration,60);
 for(const authorization of ['','Bearer wrong','Basic credentials']) {assert.equal((await route.GET(request({authorization}))).status,401);assert.deepEqual(state.calls,[]);}
 assert.equal((await route.GET(request({search:'?date=2026-01-01'}))).status,400);assert.deepEqual(state.calls,[]);
 let response=await route.GET(request());assert.equal(response.status,200);assert.equal(response.headers['Cache-Control'],'no-store');assert.deepEqual(state.calls,['daily','history']);
 state.calls=[];state.daily=true;response=await route.GET(request());assert.equal(response.status,204);assert.deepEqual(state.calls,['daily']);
 state.calls=[];state.daily=false;state.historyError=true;response=await route.GET(request());assert.equal(response.status,503);assert.equal(response.body.error,'history_unavailable');
});

class Deferred extends Error {code='ngx_deferred';}
function continuationFixture() {
 const state={claim:[{trade_date:'2026-11-27',slot:'16:30',token:'fenced-token'}],outcome:146,error:null,rpcs:[],imports:[]};
 const db={rpc:async(name,args)=>{state.rpcs.push([name,args]);return name==='market_claim_daily_continuation'?{data:state.claim,error:null}:{data:true,error:null};}};
 const loaded=load('lib/market/daily-continuation.ts',{
  'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'./official':{NgxDeferredError:Deferred,importOfficialEod:async(...args)=>{state.imports.push(args);if(state.error)throw state.error;return state.outcome;}},'./official-parser.mjs':{officialSummaryUrl},
 });
 return {state,resume:loaded.resumeDailyNgx};
}
test('daily continuation uses only frozen claim values and performs one import',async()=>{
 const {state,resume}=continuationFixture();assert.equal(await resume(),true);
 assert.deepEqual(state.imports,[['2026-11-27','16:30','fenced-token']]);assert.deepEqual(state.rpcs.map(x=>x[0]),['market_claim_daily_continuation']);
 state.claim=[];assert.equal(await resume(),false);assert.equal(state.imports.length,1);
});
test('daily admission deferral preserves attempt checkpoint and does not mark a failure',async()=>{
 const {state,resume}=continuationFixture();state.error=new Deferred('paced');
 assert.equal(await resume(),true);assert.equal(state.imports.length,1);assert.deepEqual(state.rpcs.map(x=>x[0]),['market_claim_daily_continuation']);
});
test('daily no-session and actual failures retain separate fenced completion statuses',async()=>{
 const {state,resume}=continuationFixture();state.outcome='no_session';assert.equal(await resume(),true);
 assert.equal(state.rpcs[1][1].p_status,'no_session');assert.equal(state.rpcs[1][1].p_token,'fenced-token');
 state.rpcs=[];state.error=Error('network');assert.equal(await resume(),true);assert.equal(state.rpcs[1][1].p_status,'failed');assert.equal(state.imports.length,2);
});
test('daily scheduler also preserves deferred work without failed completion',async()=>{
 const completed=[];let calls=0;
 const result=await runScheduledImport({authorization:`Bearer ${'s'.repeat(32)}`,secret:'s'.repeat(32),now:new Date('2026-11-27T15:30:00Z'),calendarLookup:async()=>true,claim:async()=> 'token',run:async()=>{calls++;throw new Deferred('paced');},complete:async(...args)=>{completed.push(args);return true;}});
 assert.equal(result,204);assert.equal(calls,1);assert.deepEqual(completed,[]);
});

function adapterFixture() {
 const state={rpcs:[],http:[],denied:false,release:true,claim:{trade_date:'2026-11-20',step:'summary',lease_token:'lease',summary_sha256:null}};
 const db={rpc:async(name,args)=>{
  state.rpcs.push([name,args]);
  if(name==='market_history_claim')return {data:[state.claim],error:null};
  if(name==='market_history_begin_request')return {data:'permit',error:null};
  if(name==='market_end_ngx_request')return {data:state.release,error:null};
  return {data:true,error:null};
 }};
 const loaded=load('lib/market/history-backfill.ts',{
  'server-only':{},'node:crypto':{createHash:()=>({update(){return this;},digest(){return 'a'.repeat(64);}})},
  '@/lib/auth/supabase':{adminClient:()=>db},'./document-cache':{documentCacheReader:{},documentCacheForPermit:token=>({token})},
  './download.mjs':{downloadNgxPdf:async(url,_fetcher,_delay,cache)=>{assert.equal(cache.token,'permit');if(state.denied)throw Error('NGX request not admitted');state.http.push(url);return new Uint8Array([37,80,68,70,45]);}},
  './official-parser.mjs':{officialSummaryUrl,officialSharesUrl,summaryReportDate},'./official-shares-parser.mjs':{},
  './official-document':{extractOfficialPages:async()=>[],officialSummaryText:()=> 'Prices for Securities Traded as of 20/11/2026\nPrinted 20/11/2026 16:08:00.000'},
  './history-parser.mjs':{},'./history-runner.mjs':{runHistoryStep},
 });
 return {state,resume:loaded.resumeHistoryBackfill};
}
test('real server adapter downloads only one document then persists its checkpoint',async()=>{
 const {state,resume}=adapterFixture();assert.equal((await resume()).status,'advanced');assert.deepEqual(state.http,[officialSummaryUrl('2026-11-20')]);
 assert.deepEqual(state.rpcs.map(x=>x[0]),['market_history_claim','market_history_begin_request','market_end_ngx_request','market_history_advance']);
 assert.equal(state.rpcs.at(-1)[1].p_sha,'a'.repeat(64));assert.equal(state.rpcs.at(-1)[1].p_token,'lease');
});
test('real server adapter records pacing denial without HTTP or a multiplied retry',async()=>{
 const {state,resume}=adapterFixture();state.denied=true;
 assert.equal((await resume()).status,'deferred');assert.deepEqual(state.http,[]);assert.equal(state.rpcs.filter(x=>x[0]==='market_history_begin_request').length,1);assert.equal(state.rpcs.at(-1)[1].p_error,'deferred');
});
