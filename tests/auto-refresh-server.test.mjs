import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function fixture() {
 const storage=new AsyncLocalStorage();let auth=0,calendarReads=0,error=null,data={calendar_date:new Date(Date.now()+3_600_000).toISOString().slice(0,10),is_trading_day:true};
 const deps={'server-only':{},'node:crypto':require('node:crypto'),'react/jsx-runtime':require('react/jsx-runtime'),'@/lib/auth/session':{async requireUser(){auth++;}},'@/lib/auth/supabase':{adminClient(){return {from(table){assert.equal(table,'market_calendar');calendarReads++;const query={select(){return query;},eq(){return query;},async maybeSingle(){return {data,error};}};return query;}};}},'@/components/auto-refresh':{RefreshReceipt(){ }},'./coordinator.mjs':{refreshUrl(value){const url=new URL(value,'https://local.invalid');url.searchParams.sort();return url.pathname+(url.search?'?'+url.searchParams:'');}},'./read-state':{refreshReadState:storage}};
 const code=ts.transpileModule(readFileSync(new URL('../lib/refresh/server.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${code}\n})`,{URLSearchParams,Date})(exports,name=>{assert.ok(name in deps,`Unexpected dependency ${name}`);return deps[name];});
 return {wrap:exports.withRefreshReceipt,storage,setError(value){error=value;},setData(value){data=value;},get auth(){return auth;},get calendarReads(){return calendarReads;},receipt(tree){return tree.props.children[0].props.value;}};
}
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('receipt follows every stored page read and preserves the actual unkeyed page tree and filter URL',async()=>{
 const f=fixture(),wait=deferred(),node={type:'ExistingStatefulClientBoundary',key:null};let complete=false;
 const result=f.wrap(async()=>{await wait.promise;return node;},'/screener')({searchParams:Promise.resolve({sector:['Banking','Telecom'],q:'Zenith',advanced:'1'})}).then(value=>{complete=true;return value;});
 await Promise.resolve();assert.equal(complete,false);assert.equal(f.calendarReads,0);
 const before=Date.now();wait.resolve();const tree=await result,receipt=f.receipt(tree);
 assert.equal(tree.props.children[1],node);assert.equal(tree.key,null);assert.equal(receipt.url,'/screener?advanced=1&q=Zenith&sector=Banking&sector=Telecom');assert.equal(receipt.ok,true);assert.ok(Date.parse(receipt.completedAt)>=before);assert.equal(f.auth,1);assert.equal(f.calendarReads,1);
});
test('confirmed backend read failures and calendar query failures cannot acknowledge a successful refresh',async()=>{
 const f=fixture();let tree=await f.wrap(async()=>{f.storage.getStore().failed=true;return null;},'/')({});assert.equal(f.receipt(tree).ok,false);
 f.setError({message:'unavailable'});tree=await f.wrap(()=>null,'/news')({});assert.equal(f.receipt(tree).ok,false);assert.equal(f.receipt(tree).calendar.isTradingDay,null);
 f.setError(null);f.setData(null);tree=await f.wrap(()=>null,'/news')({});assert.equal(f.receipt(tree).ok,true,'missing calendar is an honest slower read, not fabricated evidence');assert.equal(f.receipt(tree).calendar.isTradingDay,null);
});
test('parallel requests isolate read-failure evidence and each committed read receives a fresh identity',async()=>{
 const f=fixture(),wait=deferred();const failed=f.wrap(async()=>{await wait.promise;f.storage.getStore().failed=true;return null;},'/')({});
 const good=await f.wrap(()=>null,'/news')({});wait.resolve();const bad=await failed;
 assert.equal(f.receipt(good).ok,true);assert.equal(f.receipt(bad).ok,false);assert.notEqual(f.receipt(good).id,f.receipt(bad).id);assert.equal(f.storage.getStore(),undefined);
});
test('a thrown page read never emits a successful receipt or a calendar side effect',async()=>{
 const f=fixture();await assert.rejects(f.wrap(()=>{throw Error('read failed');},'/')({}),/read failed/);assert.equal(f.calendarReads,0);
});
