import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';

function compile(path,deps){
 const code=ts.transpileModule(readFileSync(new URL('../'+path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${code}\n})`,{console,Date,Map,Set})(exports,name=>{assert.ok(name in deps,name);return deps[name];});return exports;
}
function setup({unavailable=false,errorTable=null,permit=null,outcome=null}={}){
 const state={actions:[],calls:0,marks:[],receipts:[],owner:0};
 const actions=Object.fromEntries(['uploadSetup','setCollectionEnabled','setStripSource','loadInitialIndices','recoverInitialIndices','startNbsVerification','finalizeNbsVerification','uploadPrices','refreshRecordedSectors'].map(name=>[name,()=>{state.calls++;}]));
 const sources=[{id:'ngx',enabled:false,stopped:true},{id:'nbs',enabled:false,stopped:true}];
 const rows={market_import_runs:[],market_publication_checks:[],strip_ngx_bootstrap:{trade_date:'2026-11-27',status:'failed',requests_used:1},strip_ngx_recovery_audits:null,strip_sources:sources,strip_jobs:{status:'failed',job_date:'2026-11-30'},strip_nbs_verification:permit,strip_nbs_verification_audits:outcome};
 const db={from(name){assert.ok(name in rows,name);const error=unavailable||errorTable===name?{}:null;const q={select(){return q},eq(){return q},in(){return q},order(){return q},limit(){return q},maybeSingle:async()=>({data:rows[name],error}),then(resolve){resolve({data:rows[name],error});}};return q;},rpc:async(name)=>{assert.ok(['market_ngx_collection_state','strip_ngx_recovery_snapshot'].includes(name));return {data:name==='market_ngx_collection_state'?'stopped':[{}],error:unavailable?{}:null};}};
 const deps={'react/jsx-runtime':jsx,'@/lib/refresh/read-state':{refreshReadFailed:v=>state.marks.push(v)},'@/lib/refresh/server':{withRefreshReceipt:(page,path)=>{state.receipts.push(path);return page;}},'@/components/auto-refresh':{RefreshForm:({action,children,...rest})=>{state.actions.push(action);return React.createElement('form',rest,children);}},'@/components/market-ui':{Card:({children,title})=>React.createElement('section',null,title,children),PageHeading:({title})=>React.createElement('h1',null,title)},'@/lib/auth/session':{requireOwner:async()=>{state.owner++;return{id:'owner'};}},'./actions':actions,'next/link':{__esModule:true,default:({href,children})=>React.createElement('a',{href},children)},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/market/validation.mjs':{watDate:()=> '2026-11-30'},'@/lib/market/manual-eod':{manualImportWindowOpen:()=>true}};
 return {state,actions,deps};
}
test('reconciled strip setup protects every owner source/stop/recovery form without invoking an action',async()=>{
 const {state,actions,deps}=setup();const Page=compile('app/(protected)/market-setup/page.tsx',deps).default;
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));
 for(const name of ['setCollectionEnabled','setStripSource','recoverInitialIndices','startNbsVerification','uploadSetup'])assert.ok(state.actions.includes(actions[name]),name);
 assert.equal(state.actions.filter(a=>a===actions.setStripSource).length,2);assert.equal(state.calls,0);assert.equal(state.owner,1);assert.deepEqual(state.receipts,['/market-setup']);assert.deepEqual(state.marks,[false]);assert.match(html,/failed daily check cannot retry today/);assert.match(html,/Recover saved initial indices/);
});
test('running NBS verification preserves an explicit guarded Stop without starting another verification',async()=>{
 const permit={status:'running',verification_day:'2026-11-30',deadline_at:new Date(Date.now()+60_000).toISOString()};
 const {state,actions,deps}=setup({permit});const Page=compile('app/(protected)/market-setup/page.tsx',deps).default;
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));
 assert.match(html,/Stop verification/);assert.doesNotMatch(html,/Finalize expired verification/);assert.equal(state.actions.includes(actions.startNbsVerification),false);assert.equal(state.actions.includes(actions.finalizeNbsVerification),false);assert.equal(state.actions.filter(a=>a===actions.setStripSource).length,3);assert.equal(state.calls,0);assert.deepEqual(state.marks,[false]);
});
test('expired NBS verification exposes guarded finalization without a refresh-side write',async()=>{
 const permit={status:'running',verification_day:'2026-11-30',deadline_at:new Date(Date.now()-60_000).toISOString()};
 const {state,actions,deps}=setup({permit});const Page=compile('app/(protected)/market-setup/page.tsx',deps).default;
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));
 assert.match(html,/Finalize expired verification/);assert.ok(state.actions.includes(actions.finalizeNbsVerification));assert.equal(state.actions.includes(actions.startNbsVerification),false);assert.equal(state.calls,0);assert.deepEqual(state.marks,[false]);
});
test('completed NBS verification preserves explicit future-day Resume and its terminal read state',async()=>{
 const permit={status:'success',verification_day:'2026-11-30',deadline_at:new Date(Date.now()-60_000).toISOString()};
 const outcome={outcome:'success',completed_at:'2026-11-30T15:00:00Z'};
 const {state,actions,deps}=setup({permit,outcome});const Page=compile('app/(protected)/market-setup/page.tsx',deps).default;
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({nbsVerification:'success'})}));
 assert.match(html,/Saved verification outcome: success/);assert.match(html,/Collection remains stopped until explicitly resumed for future ordinary days/);assert.equal(state.actions.includes(actions.startNbsVerification),false);assert.equal(state.actions.includes(actions.finalizeNbsVerification),false);assert.equal(state.actions.filter(a=>a===actions.setStripSource).length,2);assert.equal(state.calls,0);assert.deepEqual(state.marks,[false]);
});
test('each new NBS status backend failure rejects a healthy refresh receipt without running actions',async()=>{
 for(const errorTable of ['strip_nbs_verification','strip_nbs_verification_audits','strip_jobs']){
  const {state,deps}=setup({errorTable});const Page=compile('app/(protected)/market-setup/page.tsx',deps).default;
  await Page({searchParams:Promise.resolve({})});assert.deepEqual(state.marks,[true],errorTable);assert.equal(state.calls,0);
 }
});
test('owner source-control read errors mark refresh failure rather than a completed healthy read',async()=>{
 const {state,deps}=setup({unavailable:true});const Page=compile('app/(protected)/market-setup/page.tsx',deps).default;
 await Page({searchParams:Promise.resolve({})});assert.deepEqual(state.marks,[true]);assert.equal(state.calls,0);
});
test('recorded-sector replay and CSV/manual import remain explicitly submitted guarded forms',async()=>{
 const {state,actions,deps}=setup();const Page=compile('app/(protected)/market-import/page.tsx',deps).default;
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({status:'sectors-ready'})}));
 assert.ok(state.actions.includes(actions.refreshRecordedSectors));assert.ok(state.actions.includes(actions.uploadPrices));assert.ok(state.actions.includes('/api/internal/ngx-eod/manual'));assert.match(html,/method="post"/);assert.match(html,/Recorded sector evidence is up to date/);assert.deepEqual(state.receipts,['/market-import']);assert.equal(state.calls,0);
});
