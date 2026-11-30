import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import ts from 'typescript';
import {createRecoveryCoordinator,submitRecoveryStep,validateRecoveryProgress} from '../lib/market/recovery-coordinator.mjs';

const epoch=Date.parse('2026-11-30T12:00:00Z');
const progress=(changes={})=>{
 const value={runId:'44000000-0000-4000-8000-000000000001',total:3,done:0,missing:0,pending:3,activated:true,requests:0,dates:['2026-10-30','2026-11-05','2026-11-09'].map(date=>({date,status:'pending',step:'summary',reason:null})),documents:[['2026-10-30','shares'],['2026-11-05','shares'],['2026-11-05','summary'],['2026-11-09','shares'],['2026-11-09','summary']].map(([date,kind])=>({date,kind,attempts:0})),collectionEnabled:true,nextDueAt:new Date(epoch).toISOString(),...changes,...(changes.done===3?{dates:['2026-10-30','2026-11-05','2026-11-09'].map(date=>({date,status:'verified',step:'import',reason:null}))}:changes.done===2&&changes.missing===1?{dates:['2026-10-30','2026-11-05','2026-11-09'].map((date,i)=>({date,status:i<2?'verified':'missing',step:'import',reason:null}))}:{})};
 return {...value,dates:value.dates.map(d=>({...d,cacheOnly:d.cacheOnly??false})),documents:value.documents.map(d=>({...d,cacheChecks:d.cacheChecks??0}))};
};
function fixture(submit) {
 let elapsed=0,wallOffset=0,visible=true,current=true,serial=0;
 const timers=new Map(),updates=[],calls=[];
 const coordinator=createRecoveryCoordinator({
  submit:async()=>{calls.push(elapsed);return submit?submit():progress();},onUpdate:state=>updates.push(state),
  isVisible:()=>visible,isCurrentPage:()=>current,now:()=>epoch+elapsed+wallOffset,elapsedNow:()=>elapsed,
  schedule:(callback,delay)=>{const id=++serial;timers.set(id,{callback,at:elapsed+delay});return id;},cancel:id=>timers.delete(id),
 });
 async function tick(ms=0){elapsed+=ms;let count=0;while(true){const entry=[...timers].find(([,x])=>x.at<=elapsed);if(!entry)break;assert.ok(++count<100,'No timer busy-loop');timers.delete(entry[0]);entry[1].callback();for(let n=0;n<5;n++)await Promise.resolve();}}
 return {coordinator,timers,updates,calls,tick,visible(value){visible=value;coordinator.visibilityChanged();},current(value){current=value;},wall(value){wallOffset=value;},get last(){return updates.at(-1);}};
}

test('construction and visibility restoration never dispatch without explicit owner start',async()=>{
 const f=fixture();await f.tick(60_000);assert.deepEqual(f.calls,[]);assert.equal(f.timers.size,0);
 f.visible(false);f.visible(true);await f.tick(60_000);assert.deepEqual(f.calls,[]);
 assert.equal(f.coordinator.start(progress()),true);await f.tick();assert.deepEqual(f.calls,[120_000]);f.coordinator.dispose();
});

test('explicit coordinator spaces starts by ten seconds, including repeated Pause/Start and clock changes',async()=>{
 const f=fixture();f.coordinator.start(progress());await f.tick();assert.deepEqual(f.calls,[0]);
 f.coordinator.stop();assert.equal(f.coordinator.start(progress()),true);await f.tick(9999);assert.deepEqual(f.calls,[0]);await f.tick(1);assert.deepEqual(f.calls,[0,10_000]);
 f.wall(600_000);f.coordinator.stop();f.coordinator.start(progress());await f.tick(9999);assert.equal(f.calls.length,2);await f.tick(1);assert.deepEqual(f.calls,[0,10_000,20_000]);
 for(let n=0;n<4;n++)await f.tick(10_000);
 for(const start of f.calls)assert.ok(f.calls.filter(x=>x>start-60_000&&x<=start).length<=6);
 f.coordinator.dispose();
});

test('server next-due backoff and an early timer do not produce premature submissions',async()=>{
 const f=fixture();f.coordinator.start(progress({nextDueAt:new Date(epoch+120_000).toISOString()}));await f.tick(119_999);assert.deepEqual(f.calls,[]);
 const timer=[...f.timers.values()][0];timer.callback();for(let n=0;n<5;n++)await Promise.resolve();assert.deepEqual(f.calls,[]);
 await f.tick(1);assert.deepEqual(f.calls,[120_000]);f.coordinator.dispose();
});

test('one request remains in flight and a stopped stale completion cannot restart or overwrite progress',async()=>{
 let finish;const f=fixture(()=>new Promise(resolve=>{finish=resolve;}));f.coordinator.start(progress());await f.tick();await f.tick(120_000);
 assert.equal(f.calls.length,1);assert.equal(f.coordinator.start(progress()),false);f.coordinator.stop();assert.equal(f.coordinator.start(progress()),false);
 finish(progress({done:3,pending:0,nextDueAt:null}));for(let n=0;n<8;n++)await Promise.resolve();
 assert.equal(f.last.running,false);assert.equal(f.last.inFlight,false);assert.equal(f.last.progress.done,0);assert.equal(f.timers.size,0);
 assert.equal(f.coordinator.start(progress()),true);await f.tick();assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('hiding, navigation and disposal stop future work and never automatically restart',async()=>{
 const f=fixture();f.coordinator.start(progress());await f.tick();f.visible(false);f.visible(true);await f.tick(60_000);assert.equal(f.calls.length,1);assert.equal(f.last.running,false);
 f.coordinator.start(progress());await f.tick();assert.equal(f.calls.length,2);f.current(false);await f.tick(10_000);assert.equal(f.calls.length,2);assert.equal(f.last.running,false);
 f.current(true);f.coordinator.start(progress());f.coordinator.dispose();await f.tick(60_000);assert.equal(f.calls.length,2);assert.equal(f.coordinator.start(progress()),false);
});

test('completion, collection Stop and a changed or malformed run stop using confirmed state only',async()=>{
 for(const result of [progress({done:2,missing:1,pending:0,nextDueAt:null}),progress({collectionEnabled:false}),progress({runId:'44000000-0000-4000-8000-000000000002'}),{...progress(),pending:-1}]){
  const f=fixture(async()=>result);f.coordinator.start(progress());await f.tick();assert.equal(f.calls.length,1);assert.equal(f.last.running,false);await f.tick(60_000);assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);
 }
 const f=fixture();assert.equal(f.coordinator.start(progress({collectionEnabled:false})),false);assert.equal(f.calls.length,0);
});

test('errors stop the local run without retry, including a finite bound on unchanged work',async()=>{
 const f=fixture(async()=>{throw Error('network failure');});f.coordinator.start(progress());await f.tick();assert.equal(f.last.running,false);await f.tick(60_000);assert.equal(f.calls.length,1);
 const bounded=fixture();bounded.coordinator.start(progress());await bounded.tick();for(let n=1;n<30;n++)await bounded.tick(10_000);assert.equal(bounded.calls.length,30);assert.equal(bounded.last.running,false);assert.match(bounded.last.message,/bounded run/);assert.equal(bounded.timers.size,0);
});

test('progress rejects invalid counters, dates or allowance shape',()=>{
 for(const value of [null,progress({total:4}),progress({done:1}),progress({pending:2}),progress({nextDueAt:null}),progress({nextDueAt:'invalid'}),progress({collectionEnabled:'true'}),progress({runId:'not-a-run'})])assert.throws(()=>validateRecoveryProgress(value),/unavailable/);
 assert.deepEqual(validateRecoveryProgress(progress()),progress());assert.ok(Object.isFrozen(validateRecoveryProgress(progress())));
});

test('submission uses the fixed owner POST with same-origin credentials and cannot start or recover',async()=>{
 let call;const result=await submitRecoveryStep(async(...args)=>{call=args;return new Response(JSON.stringify(progress()),{headers:{'Content-Type':'application/json; charset=utf-8'}});});
 assert.deepEqual(result,progress());assert.equal(call[0],'/api/internal/ngx-history/recovery');
 assert.deepEqual(call[1],{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:'action=resume'});
});

test('submission refuses failed status, auth redirect, HTML login, invalid JSON and network failure',async()=>{
 for(const status of [401,403,409,429,500,503])await assert.rejects(()=>submitRecoveryStep(async()=>new Response(JSON.stringify({error:'unavailable'}),{status,headers:{'Content-Type':'application/json'}})),/unavailable/);
 await assert.rejects(()=>submitRecoveryStep(async()=>({ok:true,redirected:true,headers:new Headers({'Content-Type':'application/json'}),json:async()=>progress()})),/unavailable/);
 await assert.rejects(()=>submitRecoveryStep(async()=>new Response('<html>Sign in</html>',{headers:{'Content-Type':'text/html'}})),/unavailable/);
 await assert.rejects(()=>submitRecoveryStep(async()=>new Response('{',{headers:{'Content-Type':'application/json'}})));
 await assert.rejects(()=>submitRecoveryStep(async()=>{throw Error('network');}),/network/);
});


function renderSavedRecovery(saved){
 const exported={};let started=0;const blockers=[];
 const source=readFileSync(new URL('../components/recovery-coordinator.tsx',import.meta.url),'utf8');
 const mocks={react:React,'react/jsx-runtime':jsxRuntime,'./auto-refresh':{useRefreshControl:()=>({readId:'synthetic-read',refreshing:false,request:()=>assert.fail('render cannot request a read')}),useRefreshBlocker:value=>blockers.push(value)},'@/lib/market/recovery-coordinator.mjs':{createRecoveryCoordinator:()=>{started++;return{start:()=>assert.fail('render cannot start')};},submitRecoveryStep:()=>assert.fail('render cannot submit')}};
 // Use the real React renderer/hooks and actual client component, not copied markup.
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(compiled,{exports:exported,require:name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];}});
 const html=renderToStaticMarkup(React.createElement(exported.RecoveryCoordinator,{initialProgress:validateRecoveryProgress(saved)}));
 return{html,started,blockers};
}
test('initial/reloaded complete recovery shows saved success,counts,requests and allthree dates without starting work',()=>{
 const saved=progress({done:3,pending:0,nextDueAt:null,requests:5,documents:progress().documents.map((d,i)=>({...d,attempts:[1,2,2,0,0][i]}))});
 for(let reload=0;reload<2;reload++){
  const rendered=renderSavedRecovery(saved);assert.equal(rendered.started,0);assert.deepEqual(rendered.blockers,[false]);
  assert.match(rendered.html,/Recovery complete\. All three dates have verified session evidence\./);assert.match(rendered.html,/Saved recovery: 3 of 3 sessions verified; 0 missing; 0 unfinished\./);assert.match(rendered.html,/5 of 15 lifetime data attempts used/);assert.doesNotMatch(rendered.html,/Start only while/);
  for(const date of ['2026-10-30','2026-11-05','2026-11-09'])assert.ok(rendered.html.includes(`<time dateTime="${date}">${date}</time>: verified · import`));
  assert.match(rendered.html,/<button[^>]*disabled=""[^>]*>Run recovery steps<\/button>/);
 }
});
test('reloaded partial/terminal recovery distinguishes saved outcomes from original backfill and preserves reasons',()=>{
 const mixed=progress({done:1,missing:1,pending:1,requests:2,documents:progress().documents.map((d,i)=>({...d,attempts:i<2?1:0})),dates:[{date:'2026-10-30',status:'verified',step:'import',reason:null},{date:'2026-11-05',status:'missing',step:'shares',reason:'identity_unresolved'},{date:'2026-11-09',status:'pending',step:'summary',reason:null}]});
 const partial=renderSavedRecovery(mixed);assert.equal(partial.started,0);assert.match(partial.html,/Saved recovery: 1 of 3 sessions verified; 1 missing; 1 unfinished/);assert.match(partial.html,/2 of 15 lifetime data attempts used\. Original backfill attempts are unchanged\./);assert.match(partial.html,/missing · shares · identity_unresolved/);assert.match(partial.html,/pending · summary/);
 const terminal=progress({done:2,missing:1,pending:0,nextDueAt:null});terminal.dates[2].reason='cached_summary_invalid';const result=renderSavedRecovery(terminal);assert.match(result.html,/Recovery finished with missing dates/);assert.match(result.html,/missing · import · cached_summary_invalid/);assert.doesNotMatch(result.html,/Start only while/);assert.equal(result.started,0);
});

test('saved cache-only validation is explicit and never inflates actualHTTPattempt counts',()=>{
 const saved=progress({requests:3,dates:[{date:'2026-10-30',status:'pending',step:'summary',reason:null},{date:'2026-11-05',status:'running',step:'summary',reason:null,cacheOnly:true},{date:'2026-11-09',status:'pending',step:'summary',reason:null}],documents:progress().documents.map((d,i)=>({...d,attempts:i===2?3:0,cacheChecks:i===2?1:0}))});
 const view=renderSavedRecovery(saved);assert.match(view.html,/3 of 15 lifetime data attempts used/);assert.match(view.html,/Cache-only validation claims: 1 used; at most 2 per document/);assert.match(view.html,/running · summary · cache-only validation/);assert.equal(view.started,0);
 assert.throws(()=>validateRecoveryProgress({...saved,documents:saved.documents.map((d,i)=>({...d,cacheChecks:i===2?3:0}))}),/unavailable/);
});
