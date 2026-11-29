// Exercise actual TypeScript server modules with a deterministic cache and
// service-client boundary; no personal data or real network/database writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {fetchCompletePages} from '../lib/market/pagination.mjs';
import {isStale,averagePriorVolume20,momentumPrior20} from '../lib/market/validation.mjs';
function load(path,deps) {
 const src=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
 const compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};const require=name=>{if(!(name in deps)) throw Error(`Unexpected dependency ${name}`);return deps[name]};
 runInNewContext(`(function(exports,require){${compiled}\n})`,{Date,URL,Intl,Map,Set,Number,Error,console})(exports,require);return exports;
}
function fixture() {
 const state={enabled:true,rights:true,flagError:false,failPrices:false,disableDuringRead:false,day:'2026-11-27',price:10,reads:0,context:'anonymous'};
 const caches=[];
 const cache={
  unstable_noStore() {},
  unstable_cache(fn,key,{tags,revalidate}) {assert.equal(revalidate,3600);const values=new Map();caches.push({tags,values});return async(...args)=>{const k=JSON.stringify(args);if(values.has(k))return values.get(k);const result=await fn(...args);values.set(k,result);return result;};},
  revalidateTag(tag,policy){assert.equal(tag,'market-public');assert.equal(policy.expire,0);for(const c of caches)if(c.tags.includes(tag))c.values.clear();},
 };
 const rows=()=>({market_instruments:[{market:'NGX',symbol:'ABC',currency:'NGN',name:'Example',sector:'Banking',secret:`private-${state.context}`}],market_eod_prices:[{market:'NGX',symbol:'ABC',currency:'NGN',trade_date:state.day,close:state.price,change_pct:null,volume:100,market_cap:null,secret:`private-${state.context}`}],market_calendar:[],market_import_runs:[{status:'success'}]});
 const db={from(table){
   const q={select(){return q},eq(){return q},lte(){return q},gte(){return q},order(){return q},
    async in(){return state.flagError?{data:null,error:Error('db')}:{data:[{name:'public_prices',enabled:state.enabled},{name:'source_rights_verified',enabled:state.rights}],error:null}},
    async range(start,end){if(table==='market_eod_prices'){state.reads++;if(state.failPrices)return{data:null,count:null,error:Error('db')};if(state.disableDuringRead)state.enabled=false}const data=rows()[table];return{data:data.slice(start,end+1),count:data.length,error:null}},
    async limit(n){return{data:rows()[table].slice(0,n),error:null}},
   };return q;
  },rpc(name,args,options){
   if(name==='market_eod_summary'){assert.equal(args.p_today,state.day);assert.equal(options.count,'exact');return db.from('market_eod_prices');}
   assert.equal(name,'import_market_csv');state.price=20;return Promise.resolve({data:1,error:null});
  }};
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'next/cache':cache,'./validation.mjs':{isStale,averagePriorVolume20,momentumPrior20,watDate:()=>state.day,parseMarketCsv:()=>[{symbol:'ABC'}]},'./pagination.mjs':{fetchCompletePages}};
 const queries=load('lib/market/queries.ts',deps);
 const importer=load('lib/market/import.ts',{...deps,'@/lib/auth/session':{requireUser:async()=>({id:'owner'})}});
 return {state,cache,queries,importer};
}
test('public cache omits personal fields across contexts and trusted import invalidates it',async()=>{
 const {state,queries,importer}=fixture();
 const first=await queries.getPublicMarket();assert.equal(first.prices[0].price,10);assert.equal('secret' in first.prices[0],false);
 state.context='second-user';const second=await queries.getPublicMarket();assert.equal(second.prices[0].price,10);assert.equal(state.reads,1);assert.equal('secret' in second.prices[0],false);
 await importer.importOwnerCsv('synthetic','https://doclib.ngxgroup.com/test.pdf');
 const refreshed=await queries.getPublicMarket();assert.equal(refreshed.prices[0].price,20);assert.equal(state.reads,2);assert.equal('secret' in refreshed.prices[0],false);
});
test('kill switches and errors never expose cached prices or cache failed reads',async()=>{
 const {state,cache,queries}=fixture();assert.equal((await queries.getPublicMarket()).prices.length,1);
 state.enabled=false;assert.equal((await queries.getPublicMarket()).prices.length,0);assert.equal((await queries.getPublicStockHistory('ABC')).length,0);
 state.enabled=true;state.rights=false;assert.equal((await queries.getPublicMarket()).prices.length,0);
 state.rights=true;state.flagError=true;assert.equal((await queries.getPublicMarket()).prices.length,0);state.flagError=false;
 cache.revalidateTag('market-public',{expire:0});state.failPrices=true;assert.equal((await queries.getPublicMarket()).prices.length,0);state.failPrices=false;
 assert.equal((await queries.getPublicMarket()).prices.length,1);
 cache.revalidateTag('market-public',{expire:0});state.disableDuringRead=true;assert.equal((await queries.getPublicMarket()).prices.length,0);
});
