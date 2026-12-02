import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {isSchedulerAuthorized} from '../lib/market/scheduler-auth.mjs';
import {runScheduledImport} from '../lib/market/scheduler-runner.mjs';
import {createHash} from 'node:crypto';
import {parseHistoricalSummary,historicalUniverse} from '../lib/market/history-parser.mjs';
import {reconcileLegacyPrices} from '../lib/market/history-reconcile.mjs';
import {fetchCompletePages} from '../lib/market/pagination.mjs';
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
 const state={role:'owner',calls:[],daily:false,historyError:false,recovery:true,recoveryError:false,progressError:false,progress:{runId:'44000000-0000-4000-8000-000000000001',total:60,done:0,missing:0,pending:60,collectionEnabled:true,nextDueAt:'2026-11-30T12:00:00Z'}};
 const deps={
  'next/server':{NextResponse:ResponseStub},
  '@/lib/auth/session':{requireOwner:async()=>{state.calls.push('authorize');if(state.role!=='owner') throw new Error('access_denied');return {id:'owner-id',role:'owner'};}},
  '@/lib/auth/supabase':{appOrigin:()=> 'https://ngxwall.test'},
  '@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized},
  '@/lib/market/daily-continuation':{resumeDailyNgx:async()=>{state.calls.push('daily');return state.daily;}},
  '@/lib/market/history-backfill':{
   startHistoryBackfill:async id=>{state.calls.push(['start',id]);return 'run';},
   resumeHistoryBackfill:async()=>{state.calls.push('history');if(state.historyError)throw Error('private detail');return {status:'advanced'};},
   recoverHistoryIdentity:async(id,date)=>{state.calls.push(['recover',id,date]);if(state.recoveryError)throw Error('private detail');return state.recovery;},
  },
  '@/lib/market/history-progress':{historyOwnerProgress:async()=>{state.calls.push('progress');if(state.progressError)throw Error('private detail');return state.progress;}},
 };
 return {state,route:load(`app/api/internal/ngx-history/${owner?'owner/':''}route.ts`,deps)};
}
function request({body='action=resume',search='',origin='https://ngxwall.test',authorization=`Bearer ${'s'.repeat(32)}`,accept='',contentLength=''}={}) {
 return {url:'https://ngxwall.test/api/internal/ngx-history/owner',nextUrl:{search},headers:new Headers({origin,authorization,accept,'content-length':contentLength}),text:async()=>body};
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
test('negotiated JSON resume confirms progress before and after one bounded step, preserving daily priority',async()=>{
 const {state,route}=routeFixture(true);let response=await route.POST(request({accept:'application/json'}));
 assert.equal(response.status,200);assert.equal(response.headers['Cache-Control'],'no-store');assert.deepEqual(response.body,state.progress);assert.deepEqual(state.calls,['authorize','progress','daily','history','progress']);
 state.calls=[];state.daily=true;response=await route.POST(request({accept:'application/json'}));assert.equal(response.status,200);assert.deepEqual(state.calls,['authorize','progress','daily','progress']);
 state.calls=[];response=await route.POST(request());assert.equal(response.status,303);assert.deepEqual(state.calls,['authorize','daily']);
});
test('negotiated resume refuses stopped or unavailable collection and never performs a completed run',async()=>{
 const {state,route}=routeFixture(true);state.progress.collectionEnabled=false;
 assert.equal((await route.POST(request({accept:'application/json'}))).status,409);assert.deepEqual(state.calls,['authorize','progress']);
 state.calls=[];state.progress.collectionEnabled=true;state.progress.pending=0;state.progress.done=60;state.progress.nextDueAt=null;
 assert.equal((await route.POST(request({accept:'application/json'}))).status,200);assert.deepEqual(state.calls,['authorize','progress']);
 state.calls=[];state.progressError=true;const failed=await route.POST(request({accept:'application/json'}));assert.equal(failed.status,503);assert.equal(failed.body.error,'history_unavailable');assert.deepEqual(state.calls,['authorize','progress']);assert.doesNotMatch(JSON.stringify(failed.body),/private detail/);
});
test('JSON cannot authorize Start or recovery and normal resume never silently recovers a failed date',async()=>{
 const {state,route}=routeFixture(true);
 for(const body of ['action=start','action=recover&date=2026-09-04']){state.calls=[];assert.equal((await route.POST(request({accept:'application/json',body}))).status,400);assert.deepEqual(state.calls,['authorize']);}
 state.calls=[];state.historyError=true;const response=await route.POST(request({accept:'application/json'}));assert.equal(response.status,503);assert.deepEqual(state.calls,['authorize','progress','daily','history']);assert.doesNotMatch(JSON.stringify(response.body),/private detail/);
});
test('owner recovery accepts only a bounded exact date form and dispatches cached recovery once',async()=>{
 const {state,route}=routeFixture(true);let response=await route.POST(request({body:'action=recover&date=2026-09-04'}));
 assert.equal(response.status,303);assert.match(response.headers.Location,/status=recovered$/);assert.deepEqual(state.calls,['authorize',['recover','owner-id','2026-09-04']]);
 state.calls=[];state.recovery=false;response=await route.POST(request({body:'action=recover&date=2026-09-04'}));assert.match(response.headers.Location,/status=not_recovered$/);assert.deepEqual(state.calls,['authorize',['recover','owner-id','2026-09-04']]);
 for(const body of ['action=recover','action=recover&date=2026-9-4','action=recover&date=2026-09-04&reset=1','date=2026-09-04&action=recover','action=recover&date=2026-09-04&url=https://evil.test']){state.calls=[];assert.equal((await route.POST(request({body}))).status,400);assert.deepEqual(state.calls,['authorize']);}
 state.calls=[];assert.equal((await route.POST(request({body:'action=recover&date=2026-09-04',contentLength:'129'}))).status,400);assert.deepEqual(state.calls,['authorize']);
});
test('recovery retains owner and Origin boundaries and handles failure without emitting private diagnostics',async()=>{
 const {state,route}=routeFixture(true);
 for(const role of ['anonymous','member']){state.role=role;state.calls=[];await assert.rejects(()=>route.POST(request({body:'action=recover&date=2026-09-04'})),/access_denied/);assert.deepEqual(state.calls,['authorize']);}
 state.role='owner';state.calls=[];assert.equal((await route.POST(request({body:'action=recover&date=2026-09-04',origin:'https://evil.test'}))).status,403);assert.deepEqual(state.calls,['authorize']);
 state.recoveryError=true;state.calls=[];const failed=await route.POST(request({body:'action=recover&date=2026-09-04'}));assert.match(failed.headers.Location,/status=unavailable$/);assert.doesNotMatch(JSON.stringify(failed),/private detail/);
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
 const state={claim:[{trade_date:'2026-11-27',slot:'16:30',token:'fenced-token'}],outcome:146,error:null,rpcs:[],imports:[],alerts:[],finish:true};
 const db={rpc:async(name,args)=>{state.rpcs.push([name,args]);return name==='market_claim_daily_continuation'?{data:state.claim,error:null}:{data:state.finish,error:null};}};
 const loaded=load('lib/market/daily-continuation.ts',{
  'server-only':{},'./ngx-policy':{ensureNgxPolicy:async()=>({ready:true,refreshed:false})},'@/lib/alerts':{emitAlert:async event=>{state.alerts.push(event);return true;}},'@/lib/auth/supabase':{adminClient:()=>db},'./official':{NgxDeferredError:Deferred},'@/lib/market-strip/ngx-bundle':{importDailyBundle:async(...args)=>{state.imports.push(args);if(state.error)throw state.error;return state.outcome;}},'./official-parser.mjs':{officialSummaryUrl},'./failure-diagnostic.mjs':{ngxFailureDiagnostic:()=>({category:'unknown',httpStatus:null}),ngxFailureStage:()=> 'unknown'},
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
 state.rpcs=[];state.error=Error('network');assert.equal(await resume(),true);assert.equal(state.rpcs[1][0],'market_finish_scheduler_slot_diagnosed');assert.equal(state.rpcs[1][1].p_reason,'unknown');assert.equal(state.imports.length,2);
});
test('daily scheduler also preserves deferred work without failed completion',async()=>{
 const completed=[];let calls=0;
 const result=await runScheduledImport({authorization:`Bearer ${'s'.repeat(32)}`,secret:'s'.repeat(32),now:new Date('2026-11-27T15:30:00Z'),calendarLookup:async()=>true,claim:async()=> 'token',run:async()=>{calls++;throw new Deferred('paced');},complete:async(...args)=>{completed.push(args);return true;}});
 assert.equal(result,204);assert.equal(calls,1);assert.deepEqual(completed,[]);
});

function adapterFixture() {
 const state={rpcs:[],http:[],denied:false,failure:null,release:true,claim:{trade_date:'2026-11-20',step:'summary',lease_token:'lease',summary_sha256:null}};
 const db={rpc:async(name,args)=>{
  state.rpcs.push([name,args]);
  if(name==='market_history_claim')return {data:[state.claim],error:null};
  if(name==='market_history_begin_request')return {data:'permit',error:null};
  if(name==='market_end_ngx_request')return {data:state.release,error:null};
  return {data:true,error:null};
 }};
 const loaded=load('lib/market/history-backfill.ts',{
  'server-only':{},'./ngx-policy':{ensureNgxPolicy:async()=>({ready:true,refreshed:false})},'node:crypto':{createHash:()=>({update(){return this;},digest(){return 'a'.repeat(64);}})},
  '@/lib/auth/supabase':{adminClient:()=>db},'./document-cache':{documentCacheReader:{get:async()=>null},documentCacheForPermit:token=>({token})},
  './download.mjs':{downloadNgxPdf:async(url,_fetcher,_delay,cache)=>{assert.equal(cache.token,'permit');if(state.failure)throw state.failure;if(state.denied)throw Error('NGX request not admitted');state.http.push(url);return new Uint8Array([37,80,68,70,45]);}},
  './official-parser.mjs':{officialSummaryUrl,officialSharesUrl,summaryReportDate},'./official-shares-parser.mjs':{},
  './official-document':{extractOfficialPages:async()=>[],officialSummaryText:()=> 'Prices for Securities Traded as of 20/11/2026\nPrinted 20/11/2026 16:08:00.000'},
  './history-parser.mjs':{},'./history-runner.mjs':{runHistoryStep},'./history-reconcile.mjs':{reconcileLegacyPrices:()=>false},'./pagination.mjs':{},'./request-permit':{recordNgxSourceResponse:async()=>{}},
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

function legacyFixture() {
 const date='2026-11-20',source=officialSummaryUrl(date);
 const state={missing:false,badIdentity:false,reads:0,text:'Prices for Securities Traded as of 20/11/2026\nPrinted 20/11/2026 16:08:00.000\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 ALPHA PLC 100.00 38.25 - 1 20\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\nEQUITIES TOTALS 1 20',rows:[{market:'NGX',symbol:'ALPHA',currency:'NGN',trade_date:date,close:'38.25',open:null,high:null,low:null,volume:'20',change_pct:null,market_cap:'100000000',source_url:source}]};
 const db={from(table){assert.equal(table,'market_eod_prices');state.reads++;const query={select(){return query;},eq(){return query;},order(){return query;},range:async(start,end)=>({data:state.rows.slice(start,end+1),error:null,count:state.rows.length})};return query;}};
 const deps={
  'server-only':{},'./ngx-policy':{ensureNgxPolicy:async()=>({ready:true,refreshed:false})},'node:crypto':{createHash},'@/lib/auth/supabase':{adminClient:()=>db},
  './document-cache':{documentCacheReader:{get:async url=>state.missing&&url===officialSharesUrl(date)?null:{body:new Uint8Array([url===source?1:2])}}},
  './request-permit':{},'./download.mjs':{},'./official-parser.mjs':{officialSummaryUrl,officialSharesUrl,summaryReportDate},
  './official-shares-parser.mjs':{parseOfficialShares:(_pages,reportDate)=>{assert.equal(reportDate,date);return {names:new Map([[state.badIdentity?'MODERN ALPHA PLC':'ALPHA PLC',[{symbol:'ALPHA'}]]]),symbols:new Set(['ALPHA'])};}},
  './official-document':{extractOfficialPages:async body=>{assert.ok(body instanceof Uint8Array);return [];},officialSummaryText:()=>state.text},
  './history-parser.mjs':{historicalUniverse,parseHistoricalSummary},'./history-reconcile.mjs':{reconcileLegacyPrices},'./pagination.mjs':{fetchCompletePages},'./history-runner.mjs':{runHistoryStep},
 };
 return {state,helper:load('lib/market/history-backfill.ts',deps).loadLegacyCompleteHistory,date};
}
test('legacy complete reuse requires full dated source parsing plus exact complete stored reconciliation',async()=>{
 const {state,helper,date}=legacyFixture();const proof=await helper(date);
 assert.ok(proof);assert.equal(proof.summaryBody[0],1);assert.equal(proof.sharesBody[0],2);assert.equal(proof.identities[0].symbol,'ALPHA');assert.equal(state.reads,1);
 state.rows[0].close='38.26';assert.equal(await helper(date),null);
});
test('two cached documents or matching row counts cannot bypass parser/identity completeness',async()=>{
 const {state,helper,date}=legacyFixture();
 state.text=state.text.replace('EQUITIES TOTALS 1 20','EQUITIES TOTALS 1 21');assert.equal(await helper(date),null);assert.equal(state.reads,0);
 state.text=state.text.replace('EQUITIES TOTALS 1 21','EQUITIES TOTALS 1 20');state.badIdentity=true;assert.equal(await helper(date),null);assert.equal(state.reads,0);
 state.badIdentity=false;state.rows[0].symbol='OTHER';assert.equal(await helper(date),null);assert.equal(state.reads,1);
});
test('legacy summary cache alone, partial dates and wrong-date source proof never skip network validation',async()=>{
 const {state,helper,date}=legacyFixture();state.missing=true;assert.equal(await helper(date),null);assert.equal(state.reads,0);
 state.missing=false;state.rows=[];assert.equal(await helper(date),null);
 state.text=state.text.replace('as of 20/11/2026','as of 19/11/2026');assert.equal(await helper(date),null);
});


test('daily real failure emits one bounded price alert only after successful fenced completion',async()=>{const{state,resume}=continuationFixture();state.error=Error('RAW_PRIVATE_NETWORK_DIAGNOSTIC');assert.equal(await resume(),true);assert.equal(state.alerts.length,1);assert.equal(state.alerts[0].kind,'price_import_failed');assert.equal(state.alerts[0].detail,'The latest NGX price import failed.');assert.doesNotMatch(JSON.stringify(state.alerts),/RAW_PRIVATE/);state.alerts=[];state.finish=false;await assert.rejects(resume(),/Daily completion unavailable/);assert.deepEqual(state.alerts,[]);});


test('cache corruption is terminal and cannot loop forever without an outbound attempt',async()=>{for(const message of ['Invalid cached document','Document cache unavailable','NGX 304 without valid cached document']){const{state,resume}=adapterFixture();state.failure=Error(message);assert.equal((await resume()).reason,'invalid_document');assert.deepEqual(state.http,[]);assert.equal(state.rpcs.at(-1)[1].p_error,'invalid_document');}});

function recoveryFixture() {
 const date='2026-09-04',summaryUrl=officialSummaryUrl(date),sharesUrl=officialSharesUrl(date);
 const state={reads:[],rpcs:[],missing:false,wrongDate:false,result:true,error:null};
 const summary=new Uint8Array([1,2,3]),shares=new Uint8Array([4,5,6]);
 const db={rpc:async(name,args)=>{state.rpcs.push([name,args]);return {data:state.result,error:state.error};}};
 const deps={
  'server-only':{},'./ngx-policy':{ensureNgxPolicy:async()=>assert.fail('Cached recovery must not refresh policy or make HTTP requests')},'node:crypto':{createHash},'@/lib/auth/supabase':{adminClient:()=>db},
  './document-cache':{documentCacheReader:{get:async url=>{state.reads.push(url);if(state.missing&&url===sharesUrl)return null;return {body:url===summaryUrl?summary:shares};}}},
  './request-permit':{},'./download.mjs':{},'./official-parser.mjs':{officialSummaryUrl,officialSharesUrl,summaryReportDate},
  './official-shares-parser.mjs':{parseOfficialShares:(_pages,reportDate)=>{assert.equal(reportDate,date);return {names:new Map([['ALPHA PLC',[{symbol:'ALPHA'}]]]),symbols:new Set(['ALPHA'])};}},
  './official-document':{extractOfficialPages:async body=>{assert.ok(body===summary||body===shares);return [];},officialSummaryText:()=>`Prices for Securities Traded as of ${state.wrongDate?'03':'04'}/09/2026\nPrinted 04/09/2026 16:08:00.000\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 ALPHA PLC 100.00 38.25 - 1 20\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\nEQUITIES TOTALS 1 20`},
  './history-parser.mjs':{historicalUniverse,parseHistoricalSummary},'./history-reconcile.mjs':{},'./pagination.mjs':{},'./history-runner.mjs':{},
 };
 return {state,date,summary,shares,summaryUrl,sharesUrl,recover:load('lib/market/history-backfill.ts',deps).recoverHistoryIdentity};
}
test('real recovery adapter parses only cached dated documents and passes actual hashes and parsed records to owner RPC',async()=>{
 const f=recoveryFixture();assert.equal(await f.recover('verified-owner',f.date),true);assert.deepEqual(f.state.reads,[f.summaryUrl,f.sharesUrl]);assert.equal(f.state.rpcs.length,1);
 const [name,args]=f.state.rpcs[0];assert.equal(name,'market_history_recover_identity');assert.equal(args.p_owner,'verified-owner');assert.equal(args.p_date,f.date);assert.equal(args.p_summary_sha,createHash('sha256').update(f.summary).digest('hex'));assert.equal(args.p_shares_sha,createHash('sha256').update(f.shares).digest('hex'));assert.equal(args.p_records.length,1);assert.equal(args.p_records[0].symbol,'ALPHA');assert.equal(args.p_records[0].tradeDate,f.date);
});
test('cached recovery refuses absent or wrong-date proof without downloads, claims, or database recovery',async()=>{
 const f=recoveryFixture();await assert.rejects(()=>f.recover('verified-owner','invalid'),/Invalid recovery date/);assert.deepEqual(f.state.reads,[]);
 f.state.missing=true;await assert.rejects(()=>f.recover('verified-owner',f.date),/Cached recovery evidence unavailable/);assert.deepEqual(f.state.rpcs,[]);
 f.state.missing=false;f.state.wrongDate=true;await assert.rejects(()=>f.recover('verified-owner',f.date));assert.deepEqual(f.state.rpcs,[]);
});
test('cached recovery preserves false or failed SQL decisions and never invents a successful recovery',async()=>{
 const f=recoveryFixture();f.state.result=false;assert.equal(await f.recover('verified-owner',f.date),false);
 f.state.result=null;await assert.rejects(()=>f.recover('verified-owner',f.date),/History recovery unavailable/);
 f.state.result=true;f.state.error={message:'private database detail'};await assert.rejects(()=>f.recover('verified-owner',f.date),/History recovery unavailable/);
});
