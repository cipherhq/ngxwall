import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';
import {fetchCompletePages} from '../lib/market/pagination.mjs';import {computeSignal,newsContribution,isValidSignalTag,safeEvidenceUrl} from '../lib/signals/policy.mjs';import {watDate} from '../lib/market/validation.mjs';import {DEFAULT_RULES,validateRules} from '../lib/rules/policy.mjs';
function fixture(){
 const now=new Date(),today=watDate(now),calendar=[];
 for(let i=-64;i<=0;i++){const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);calendar.push({calendar_date:d.toISOString().slice(0,10),is_trading_day:![0,6].includes(d.getUTCDay())});}
 const tradeDate=calendar.filter(d=>d.is_trading_day&&Date.parse(d.calendar_date+'T16:00:00+01:00')<=now.getTime()).at(-1).calendar_date;
 const prior=calendar.filter(d=>d.is_trading_day&&d.calendar_date<tradeDate).slice(-20);
 const sourceRows=[{id:'a',name:'A',source_type:'news',publisher_group:'a',independence_verified:true},{id:'b',name:'B',source_type:'news',publisher_group:'b',independence_verified:true}];
 const articles=sourceRows.map((s,i)=>({id:'article'+i,source_id:s.id,cluster_id:'cluster',headline:'Alpha earnings rise',url:'https://example.test/'+i,published_at:new Date(now.getTime()-60000).toISOString()}));
 const tags=articles.map((a,i)=>({id:'tag'+i,article_id:a.id,created_at:new Date(now.getTime()-30000).toISOString(),sentiment:1,impact:5,confidence:1,horizon:7,tickers:[{symbol:'ALPHA',direction:'up'}]}));
 const rows={paper_execution_policies:[],strategy_rule_versions:[{revision:2,rules:{...DEFAULT_RULES},created_at:new Date(now.getTime()-120000).toISOString()}],market_calendar:calendar,market_verified_signal_history:prior.map((p,i)=>({market:'NGX',currency:'NGN',symbol:'ALPHA',trade_date:p.calendar_date,close:i===0?100:120,volume:1000000})).concat([{market:'NGX',currency:'NGN',symbol:'ALPHA',trade_date:tradeDate,close:120,volume:2000000}]),news_articles:articles,news_tags:tags,news_sources:sourceRows,market_fundamental_snapshots:[{id:'f',market:'NGX',currency:'NGN',symbol:'ALPHA',pe:5,dividend_yield:10,as_of:tradeDate,source_url:'https://example.test/filing',created_at:new Date(now.getTime()-30000).toISOString()}]};
 const market={enabled:true,prices:[{symbol:'ALPHA',name:'Alpha Plc',sector:'Banking',market:'NGX',currency:'NGN',price:120,volume:2000000,stale:false,tradeDate}],latestImportFailed:false};
 const state={authorized:true,fail:null,calls:[],rows,authChecks:0,jobMarketReads:0};
 const db={rpc(name,args){if(name==='primary_fundamental_projection'){assert.ok(Number.isFinite(Date.parse(args.p_now)));state.calls.push(name);return Promise.resolve({data:state.primary??[],error:null});}assert.equal(name,'market_verified_signal_history');assert.ok(args.p_from<=args.p_today);state.rpcArgs=args;return this.from(name);},from(table){assert.ok(table in rows);state.calls.push(table);const q={select(){return q},eq(){return q},is(){return q},limit(){return q},gte(){return q},lte(){return q},lt(){return q},order(){return q},in(){return q},range(start,end){return Promise.resolve(state.fail===table?{error:Error('outage'),data:null,count:null}:{error:null,data:rows[table].slice(start,end+1),count:rows[table].length});},then(resolve){resolve(state.fail===table?{error:Error('outage'),data:null}:{error:null,data:rows[table]});}};return q;}};
 const deps={'server-only':{},react:{cache:fn=>fn},'next/cache':{unstable_noStore(){}},'@/lib/auth/session':{requireUser:async()=>{state.authChecks++;if(!state.authorized)throw Error('redirect:/login');return {id:'member'};}},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/market/queries':{getBaseMarket:async()=>market,readMarketForJob:async()=>{state.jobMarketReads++;return market;}},'@/lib/rules/policy.mjs':{DEFAULT_RULES,validateRules},'@/lib/market/pagination.mjs':{fetchCompletePages},'@/lib/market/validation.mjs':{watDate},'./policy.mjs':{computeSignal,newsContribution,isValidSignalTag,safeEvidenceUrl}};
 const src=readFileSync(new URL('../lib/signals/queries.ts',import.meta.url),'utf8'),compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,exports={};
 runInNewContext(`(function(exports,require){${compiled}\n})`,{Date,Intl,Map,Set,Number,console:{error(){}}})(exports,name=>{if(name==='@/lib/refresh/read-state')return {refreshReadFailed(){}};if(name==='@/lib/refresh/server')return {withRefreshReceipt:page=>page};if(name==='@/components/auto-refresh')return {RefreshForm:'form',RefreshToolbar:()=>null};assert.ok(name in deps,name);return deps[name]});return {state,queries:exports};
}
test('server signals use stored bounded projections and preserve safe complete score with no side effects',async()=>{
 const {state,queries}=fixture();const r=await queries.getSignals();assert.equal(r.unavailable,false);assert.equal(r.signals[0].score,100);assert.equal(r.signals[0].levels.rulesRevision,2);assert.equal(r.market.prices[0].symbol,'ALPHA');assert.equal((await queries.getSignal('ALPHA')).score,100);assert.equal(await queries.getSignal('bad symbol'),null);assert.ok(state.calls.includes('news_tags'));
});
test('anonymous access fails before any stored input read and backend failures are distinct from absent evidence',async()=>{
 const {state,queries}=fixture();state.authorized=false;await assert.rejects(queries.getSignals(),/redirect/);assert.deepEqual(state.calls,[]);state.authorized=true;state.fail='news_tags';let r=await queries.getSignals();assert.equal(r.unavailable,true);assert.equal(r.signals.length,0);assert.equal(r.market.prices.length,1);state.fail=null;state.rows.news_tags=[];r=await queries.getSignals();assert.equal(r.unavailable,false);assert.equal(r.signals[0].score,100);
});
test('query ticker indexing never resurrects older tag associations removed by a newer tag',async()=>{
 const {state,queries}=fixture();state.rows.news_tags.push({...state.rows.news_tags[0],id:'newer',created_at:new Date(Date.now()-1000).toISOString(),tickers:[]});const r=await queries.getSignals();assert.equal(r.unavailable,false);assert.equal(r.signals[0].score,100);assert.equal(r.signals[0].evidence.length,1);
});
test('chart retains dated exact-ticker stories older than seven days without changing scoring eligibility',async()=>{
 const {state,queries}=fixture(),now=new Date(),old=new Date(now.getTime()-10*86400000).toISOString();
 state.rows.news_articles=state.rows.news_articles.map(a=>({...a,market:'NGX',currency:'NGN',published_at:old}));state.rows.news_tags=state.rows.news_tags.map(t=>({...t,horizon:0,confidence:.2}));state.rows.news_sources.forEach(s=>s.independence_verified=false);
 const from=watDate(new Date(now.getTime()-20*86400000)),to=watDate(now);
 const result=await queries.getChartEvidence('ALPHA',from,to);assert.equal(result.unavailable,false);assert.equal(result.evidence.length,2);assert.ok(result.evidence.every(e=>e.eligible===false));assert.ok(state.calls.every(table=>['news_articles','news_tags','news_sources'].includes(table)));assert.equal((await queries.getSignals()).signals[0].components[0].value,null);
});
test('chart is independent of unavailable market/fundamentals/house data and latest tag removal wins',async()=>{
 const {state,queries}=fixture(),today=watDate(new Date());state.rows.news_articles.forEach(a=>{a.market='NGX';a.currency='NGN'});state.fail='market_fundamental_snapshots';
 let result=await queries.getChartEvidence('ALPHA',today,today);assert.equal(result.unavailable,false);assert.equal(result.evidence.length,2);assert.ok(state.calls.every(table=>['news_articles','news_tags','news_sources'].includes(table)));
 state.rows.news_tags.push({...state.rows.news_tags[0],id:'newest',created_at:new Date(Date.now()-1000).toISOString(),tickers:[]});result=await queries.getChartEvidence('ALPHA',today,today);assert.equal(result.evidence.length,1);
});
test('chart suppresses future publication/tag, unsafe source URL, malformed tags and out-of-range WAT date',async()=>{
 const {state,queries}=fixture(),now=new Date(),today=watDate(now);state.rows.news_articles.forEach(a=>{a.market='NGX';a.currency='NGN'});
 const baseArticle={...state.rows.news_articles[0]},baseTag={...state.rows.news_tags[0]};
 for(const article of [{published_at:new Date(now.getTime()+60000).toISOString()},{url:'javascript:alert(1)'},{published_at:new Date(now.getTime()-3*86400000).toISOString()}]){
  state.rows.news_articles=[{...baseArticle,...article}];state.rows.news_tags=[baseTag];const result=await queries.getChartEvidence('ALPHA',today,today);assert.equal(result.unavailable,false);assert.equal(result.evidence.length,0);
 }
 state.rows.news_articles=[baseArticle];for(const tag of [{created_at:new Date(now.getTime()+60000).toISOString()},{impact:99},{tickers:[{symbol:'OTHER',direction:'up'}]}]){
  state.rows.news_tags=[{...baseTag,...tag}];assert.equal((await queries.getChartEvidence('ALPHA',today,today)).evidence.length,0);
 }
});
test('chart pagination overflow, source/tag outage and invalid range fail visibly; anon cannot read',async()=>{
 const {state,queries}=fixture(),today=watDate(new Date());state.rows.news_articles.forEach(a=>{a.market='NGX';a.currency='NGN'});
 for(const table of ['news_articles','news_sources','news_tags']){state.fail=table;assert.equal((await queries.getChartEvidence('ALPHA',today,today)).unavailable,true);}state.fail=null;
 const original=state.rows.news_articles;state.rows.news_articles=Array.from({length:10001},(_,i)=>({...original[0],id:'article'+i}));assert.equal((await queries.getChartEvidence('ALPHA',today,today)).unavailable,true);
 assert.equal((await queries.getChartEvidence('ALPHA','2026-02-30',today)).unavailable,true);assert.equal((await queries.getChartEvidence('bad symbol',today,today)).unavailable,true);
 state.authorized=false;state.calls=[];await assert.rejects(queries.getChartEvidence('ALPHA',today,today),/redirect/);assert.equal(state.calls.length,0);
});
test('chart bounds use publication WAT date rather than UTC date at midnight',async()=>{
 const {state,queries}=fixture();state.rows.news_articles=[{...state.rows.news_articles[0],market:'NGX',currency:'NGN',published_at:'2026-11-19T23:30:00Z'}];state.rows.news_tags=[state.rows.news_tags[0]];
 assert.equal((await queries.getChartEvidence('ALPHA','2026-11-20','2026-11-20')).evidence.length,1);
 assert.equal((await queries.getChartEvidence('ALPHA','2026-11-19','2026-11-19')).evidence.length,0);
});

test('authorized job core reads stored signal and house inputs without fabricating an authenticated session',async()=>{
 const {state,queries}=fixture();state.authorized=false;
 const result=await queries.readSignalsForJob();assert.equal(result.unavailable,false);assert.equal(result.signals[0].score,100);assert.equal(result.signals[0].levels.rulesRevision,2);assert.equal(result.houseRevision,2);assert.equal(state.authChecks,0);assert.equal(state.jobMarketReads,1);assert.ok(state.calls.includes('strategy_rule_versions'));
 const calls=state.calls.length;await assert.rejects(queries.getSignals(),/redirect/);assert.equal(state.calls.length,calls);assert.equal(state.authChecks,1);
});

test('scoring cannot use raw unverified history or an unverified current quote',async()=>{
 const {state,queries}=fixture();let result=await queries.getSignals();assert.equal(result.signals[0].score,100);assert.ok(state.calls.includes('market_verified_signal_history'));assert.ok(!state.calls.includes('market_eod_prices'));
 state.rows.market_verified_signal_history.pop();result=await queries.getSignals();assert.equal(result.unavailable,false);assert.equal(result.signals[0].score,null);assert.equal(result.signals[0].levels,null);
});
test('one absent prior session is disclosed and remaining verified observations can score',async()=>{
 const {state,queries}=fixture();state.rows.market_verified_signal_history.splice(5,1);const result=await queries.getSignals();assert.equal(result.signals[0].score,100);assert.equal(result.signals[0].historyObservations,19);assert.ok(result.signals[0].levels);assert.match(result.signals[0].components[1].reason,/19 observed of 20/);
});

test('signal history bounds use WAT midnight consistently with the capped database window',async()=>{
 const {state,queries}=fixture();await queries.readSignalsForJob(new Date('2026-11-29T23:30:00Z'));
 assert.equal(state.rpcArgs.p_today,'2026-11-30');assert.equal((Date.parse(state.rpcArgs.p_today)-Date.parse(state.rpcArgs.p_from))/86400000,64);
});
test('reads the current stored threshold configuration and fails closed on bad values',async()=>{
 const {state,queries}=fixture();state.rows.paper_execution_policies=[{policy:{signalThresholds:{minScore:95,minCoverage:80}}}];
 let result=await queries.getSignals();assert.equal(result.unavailable,false);assert.equal(result.signalThresholds.minScore,95);
 state.rows.news_tags=[];for(const row of state.rows.market_verified_signal_history)row.volume=4000000;result=await queries.getSignals();assert.ok(result.signals[0].score<95);assert.equal(result.signals[0].levels,null);
 state.rows.paper_execution_policies=[{policy:{signalThresholds:{minScore:101,minCoverage:80}}}];result=await queries.getSignals();assert.equal(result.unavailable,true);
});
test('derived backfill links take effect only after their recorded creation time',async()=>{
 const {state,queries}=fixture();const now=Date.now();
 state.rows.news_tags=state.rows.news_tags.map(tag=>({...tag,deterministic_tickers:[],deterministic_matched_at:new Date(now+60000).toISOString()}));
 let result=await queries.readSignalsForJob(new Date(now));assert.equal(result.unavailable,false);assert.equal(result.signals[0].evidence.length,2);
 state.rows.news_tags=state.rows.news_tags.map(tag=>({...tag,deterministic_matched_at:new Date(now-1000).toISOString()}));
 result=await queries.readSignalsForJob(new Date(now));assert.equal(result.unavailable,false);assert.equal(result.signals[0].evidence.length,0);
});
test('reviewed ticker corrections take effect only at their own recorded time',async()=>{
 const {state,queries}=fixture(),now=Date.now();
 state.rows.news_tags=state.rows.news_tags.map(tag=>({...tag,deterministic_tickers:[],deterministic_matched_at:new Date(now-60000).toISOString(),reviewed_ticker_additions:[{symbol:'ALPHA',direction:'up'}],reviewed_ticker_added_at:new Date(now+60000).toISOString()}));
 let result=await queries.readSignalsForJob(new Date(now));assert.equal(result.unavailable,false);assert.equal(result.signals[0].evidence.length,0);
 state.rows.news_tags=state.rows.news_tags.map(tag=>({...tag,reviewed_ticker_added_at:new Date(now-1000).toISOString()}));
 result=await queries.readSignalsForJob(new Date(now));assert.equal(result.unavailable,false);assert.equal(result.signals[0].evidence.length,2);
});
