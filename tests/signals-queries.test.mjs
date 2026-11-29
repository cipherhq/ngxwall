import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';
import {fetchCompletePages} from '../lib/market/pagination.mjs';import {computeSignal} from '../lib/signals/policy.mjs';import {watDate} from '../lib/market/validation.mjs';
function fixture(){
 const now=new Date(),today=watDate(now),calendar=[];
 for(let i=-64;i<=0;i++){const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);calendar.push({calendar_date:d.toISOString().slice(0,10),is_trading_day:![0,6].includes(d.getUTCDay())});}
 const tradeDate=calendar.filter(d=>d.is_trading_day).at(-1).calendar_date;
 const prior=calendar.filter(d=>d.is_trading_day&&d.calendar_date<tradeDate).slice(-20);
 const sourceRows=[{id:'a',name:'A',source_type:'news',publisher_group:'a',independence_verified:true},{id:'b',name:'B',source_type:'news',publisher_group:'b',independence_verified:true}];
 const articles=sourceRows.map((s,i)=>({id:'article'+i,source_id:s.id,cluster_id:'cluster',headline:'Alpha earnings rise',url:'https://example.test/'+i,published_at:new Date(now.getTime()-60000).toISOString()}));
 const tags=articles.map((a,i)=>({id:'tag'+i,article_id:a.id,created_at:new Date(now.getTime()-30000).toISOString(),sentiment:1,impact:5,confidence:1,horizon:7,tickers:[{symbol:'ALPHA',direction:'up'}]}));
 const rows={market_calendar:calendar,market_eod_prices:prior.map((p,i)=>({market:'NGX',currency:'NGN',symbol:'ALPHA',trade_date:p.calendar_date,close:i===0?100:120,volume:1000000})),news_articles:articles,news_tags:tags,news_sources:sourceRows,market_fundamental_snapshots:[{id:'f',market:'NGX',currency:'NGN',symbol:'ALPHA',pe:5,dividend_yield:10,as_of:tradeDate,source_url:'https://example.test/filing',created_at:new Date(now.getTime()-30000).toISOString()}]};
 const market={enabled:true,prices:[{symbol:'ALPHA',name:'Alpha Plc',sector:'Banking',market:'NGX',currency:'NGN',price:120,volume:2000000,stale:false,tradeDate}],latestImportFailed:false};
 const state={authorized:true,fail:null,calls:[],rows};
 const db={from(table){assert.ok(table in rows);state.calls.push(table);const q={select(){return q},eq(){return q},gte(){return q},lte(){return q},order(){return q},in(){return q},range(start,end){return Promise.resolve(state.fail===table?{error:Error('outage'),data:null,count:null}:{error:null,data:rows[table].slice(start,end+1),count:rows[table].length});},then(resolve){resolve(state.fail===table?{error:Error('outage'),data:null}:{error:null,data:rows[table]});}};return q;}};
 const deps={'server-only':{},react:{cache:fn=>fn},'next/cache':{unstable_noStore(){}},'@/lib/auth/session':{requireUser:async()=>{if(!state.authorized)throw Error('redirect:/login');return {id:'member'};}},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/market/queries':{getBaseMarket:async()=>market},'@/lib/rules/queries':{getHouseRules:async()=>({revision:2,rules:{stopPct:10,target1Pct:15,target2Pct:30,pauseNewTrades:false}})},'@/lib/market/pagination.mjs':{fetchCompletePages},'@/lib/market/validation.mjs':{watDate},'./policy.mjs':{computeSignal}};
 const src=readFileSync(new URL('../lib/signals/queries.ts',import.meta.url),'utf8'),compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,exports={};
 runInNewContext(`(function(exports,require){${compiled}\n})`,{Date,Intl,Map,Set,Number,console:{error(){}}})(exports,name=>{assert.ok(name in deps,name);return deps[name]});return {state,queries:exports};
}
test('server signals use stored bounded projections and preserve safe complete score with no side effects',async()=>{
 const {state,queries}=fixture();const r=await queries.getSignals();assert.equal(r.unavailable,false);assert.equal(r.signals[0].score,100);assert.equal(r.signals[0].levels.rulesRevision,2);assert.equal(r.market.prices[0].symbol,'ALPHA');assert.equal((await queries.getSignal('ALPHA')).score,100);assert.equal(await queries.getSignal('bad symbol'),null);assert.ok(state.calls.includes('news_tags'));
});
test('anonymous access fails before any stored input read and backend failures are distinct from absent evidence',async()=>{
 const {state,queries}=fixture();state.authorized=false;await assert.rejects(queries.getSignals(),/redirect/);assert.deepEqual(state.calls,[]);state.authorized=true;state.fail='news_tags';let r=await queries.getSignals();assert.equal(r.unavailable,true);assert.equal(r.signals.length,0);assert.equal(r.market.prices.length,1);state.fail=null;state.rows.news_tags=[];r=await queries.getSignals();assert.equal(r.unavailable,false);assert.equal(r.signals[0].score,null);
});
test('query ticker indexing never resurrects older tag associations removed by a newer tag',async()=>{
 const {state,queries}=fixture();state.rows.news_tags.push({...state.rows.news_tags[0],id:'newer',created_at:new Date(Date.now()-1000).toISOString(),tickers:[]});const r=await queries.getSignals();assert.equal(r.unavailable,false);assert.equal(r.signals[0].score,null);assert.equal(r.signals[0].evidence.length,1);
});
