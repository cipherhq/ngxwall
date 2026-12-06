// Exercise actual TypeScript server modules with a deterministic cache and
// service-client boundary; no personal data or real network/database writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {fetchCompletePages} from '../lib/market/pagination.mjs';
import {isStale,isEodDateReady,averagePriorVolume20,momentumPrior20} from '../lib/market/validation.mjs';
function load(path,deps) {
 const src=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
 const compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};const require=name=>{if(name==='@/lib/refresh/read-state')return {refreshReadFailed(){}};if(name==='@/lib/refresh/server')return {withRefreshReceipt:page=>page};if(name==='@/components/auto-refresh')return {RefreshForm:'form',RefreshToolbar:()=>null};if(!(name in deps)) throw Error(`Unexpected dependency ${name}`);return deps[name]};
 runInNewContext(`(function(exports,require){${compiled}\n})`,{Date,URL,Intl,Map,Set,Number,Error,console})(exports,require);return exports;
}
function fixture() {
 const state={enabled:false,rights:true,flagError:false,failPrices:false,disableDuringRead:false,day:'2026-11-27',tradeDay:'2026-11-27',calendar:[],price:10,reads:0,context:'member',authorized:true};
 const caches=[];
 const cache={
  unstable_noStore() {},
  unstable_cache(fn,key,{tags,revalidate}) {assert.equal(revalidate,3600);const values=new Map();caches.push({tags,values});return async(...args)=>{const k=JSON.stringify(args);if(values.has(k))return values.get(k);const result=await fn(...args);values.set(k,result);return result;};},
  revalidateTag(tag,policy){assert.equal(tag,'market-public');assert.equal(policy.expire,0);for(const c of caches)if(c.tags.includes(tag))c.values.clear();},
 };
 const rows=()=>({market_instruments:[{market:'NGX',symbol:'ABC',currency:'NGN',name:'Example',sector:'Banking',secret:`private-${state.context}`}],market_eod_prices:[{market:'NGX',symbol:'ABC',currency:'NGN',trade_date:state.tradeDay,close:state.price,change_pct:null,volume:100,market_cap:null,secret:`private-${state.context}`}],market_calendar:state.calendar,market_import_runs:[{status:'success'}]});
 const db={from(table){
   const q={select(){return q},eq(){return q},lte(){return q},gte(){return q},order(){return q},
    async maybeSingle(){return state.flagError?{data:null,error:Error('db')}:{data:{enabled:state.rights},error:null}},
    async range(start,end){if(table==='market_eod_prices'){state.reads++;if(state.failPrices)return{data:null,count:null,error:Error('db')};if(state.disableDuringRead)state.enabled=false}const data=rows()[table];return{data:data.slice(start,end+1),count:data.length,error:null}},
    async limit(n){return{data:rows()[table].slice(0,n),error:null}},
   };return q;
  },rpc(name,args,options){
   if(name==='market_eod_summary'){assert.equal(args.p_today,state.day);assert.equal(options.count,'exact');return db.from('market_eod_prices');}
   assert.equal(name,'import_market_csv');state.price=20;return Promise.resolve({data:1,error:null});
  }};
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/auth/session':{requireUser:async()=>{if(!state.authorized)throw Error('redirect:/login');return {id:'member'}}},'next/cache':cache,'./validation.mjs':{isStale,isEodDateReady,averagePriorVolume20,momentumPrior20,watDate:()=>state.day,parseMarketCsv:()=>[{symbol:'ABC'}]},'./pagination.mjs':{fetchCompletePages}};
 let queries;deps['@/lib/signals/queries']={getSignals:async()=>({signals:[],unavailable:false,market:await queries.getBaseMarket()})};
 const loadedQueries=load('lib/market/queries.ts',deps);queries=loadedQueries;
 const importer=load('lib/market/import.ts',{...deps,'@/lib/auth/session':{requireOwner:async()=>({id:'owner'})}});
 return {state,cache,queries,importer};
}
test('signed-in users see private prices with public_prices off and data is not cached',async()=>{
 const {state,queries}=fixture();
 const first=await queries.getPublicMarket();assert.equal(state.enabled,false);assert.equal(first.prices[0].price,10);assert.equal('secret' in first.prices[0],false);
 state.price=20;assert.equal((await queries.getPublicMarket()).prices[0].price,20);assert.equal(state.reads,2);
 state.authorized=false;await assert.rejects(queries.getPublicMarket(),/redirect/);await assert.rejects(queries.getPublicStockHistory('ABC'),/redirect/);
});
test('stopping collection preserves private prices; query errors fail closed',async()=>{
 const {state,queries}=fixture();state.rights=false;assert.equal((await queries.getPublicMarket()).prices.length,1);
 state.failPrices=true;assert.equal((await queries.getPublicMarket()).prices.length,0);
});

test('real market projection retains an older dated close as stale and hides pre-close EOD',async()=>{
 const {state,queries}=fixture();state.day='2026-12-06';state.tradeDay='2026-12-03';state.calendar=[['2026-12-03',true],['2026-12-04',true],['2026-12-05',false],['2026-12-06',false]].map(([calendar_date,is_trading_day])=>({calendar_date,is_trading_day}));
 const market=await queries.readMarketForJob(state.day,new Date('2026-12-06T12:00:00Z'));assert.equal(market.prices.length,1);assert.equal(market.prices[0].stale,true);assert.equal(market.prices[0].asOfLabel,'Close, Dec 3');
 state.day='2026-12-04';state.tradeDay='2026-12-04';const before=await queries.readMarketForJob(state.day,new Date('2026-12-04T14:59:59Z'));assert.equal(before.prices.length,0);const after=await queries.readMarketForJob(state.day,new Date('2026-12-04T15:00:00Z'));assert.equal(after.prices.length,1);assert.equal(after.prices[0].stale,false);
});
