import test from 'node:test';
import assert from 'node:assert/strict';
import {createHistoryCoordinator,submitHistoryStep,validateHistoryProgress} from '../lib/market/history-coordinator.mjs';

const epoch=Date.parse('2026-11-30T12:00:00Z');
const progress=(changes={})=>({runId:'44000000-0000-4000-8000-000000000001',total:60,done:0,missing:0,pending:60,collectionEnabled:true,nextDueAt:new Date(epoch).toISOString(),...changes});
function fixture(submit) {
 let elapsed=0,wallOffset=0,visible=true,current=true,serial=0;
 const timers=new Map(),updates=[],calls=[];
 const coordinator=createHistoryCoordinator({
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
 finish(progress({done:60,pending:0,nextDueAt:null}));for(let n=0;n<8;n++)await Promise.resolve();
 assert.equal(f.last.running,false);assert.equal(f.last.inFlight,false);assert.equal(f.last.progress.done,0);assert.equal(f.timers.size,0);
 assert.equal(f.coordinator.start(progress()),true);await f.tick();assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('hiding, navigation and disposal stop future work and never automatically restart',async()=>{
 const f=fixture();f.coordinator.start(progress());await f.tick();f.visible(false);f.visible(true);await f.tick(60_000);assert.equal(f.calls.length,1);assert.equal(f.last.running,false);
 f.coordinator.start(progress());await f.tick();assert.equal(f.calls.length,2);f.current(false);await f.tick(10_000);assert.equal(f.calls.length,2);assert.equal(f.last.running,false);
 f.current(true);f.coordinator.start(progress());f.coordinator.dispose();await f.tick(60_000);assert.equal(f.calls.length,2);assert.equal(f.coordinator.start(progress()),false);
});

test('completion, collection Stop and a changed or malformed run stop using confirmed state only',async()=>{
 for(const result of [progress({done:59,missing:1,pending:0,nextDueAt:null}),progress({collectionEnabled:false}),progress({runId:'44000000-0000-4000-8000-000000000002'}),{...progress(),pending:-1}]){
  const f=fixture(async()=>result);f.coordinator.start(progress());await f.tick();assert.equal(f.calls.length,1);assert.equal(f.last.running,false);await f.tick(60_000);assert.equal(f.calls.length,1);assert.equal(f.timers.size,0);
 }
 const f=fixture();assert.equal(f.coordinator.start(progress({collectionEnabled:false})),false);assert.equal(f.calls.length,0);
});

test('errors stop the local run without retry, including a finite bound on unchanged work',async()=>{
 const f=fixture(async()=>{throw Error('network failure');});f.coordinator.start(progress());await f.tick();assert.equal(f.last.running,false);await f.tick(60_000);assert.equal(f.calls.length,1);
 const bounded=fixture();bounded.coordinator.start(progress());await bounded.tick();for(let n=1;n<480;n++)await bounded.tick(10_000);assert.equal(bounded.calls.length,480);assert.equal(bounded.last.running,false);assert.match(bounded.last.message,/bounded run/);assert.equal(bounded.timers.size,0);
});

test('progress rejects invalid counters, dates or allowance shape',()=>{
 for(const value of [null,progress({total:61}),progress({done:1}),progress({pending:59}),progress({nextDueAt:null}),progress({nextDueAt:'invalid'}),progress({collectionEnabled:'true'}),progress({runId:'not-a-run'})])assert.throws(()=>validateHistoryProgress(value),/unavailable/);
 assert.deepEqual(validateHistoryProgress(progress()),progress());assert.ok(Object.isFrozen(validateHistoryProgress(progress())));
});

test('submission uses the fixed owner POST with same-origin credentials and cannot start or recover',async()=>{
 let call;const result=await submitHistoryStep(async(...args)=>{call=args;return new Response(JSON.stringify(progress()),{headers:{'Content-Type':'application/json; charset=utf-8'}});});
 assert.deepEqual(result,progress());assert.equal(call[0],'/api/internal/ngx-history/owner');
 assert.deepEqual(call[1],{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:'action=resume'});
});

test('submission refuses failed status, auth redirect, HTML login, invalid JSON and network failure',async()=>{
 for(const status of [401,403,409,429,500,503])await assert.rejects(()=>submitHistoryStep(async()=>new Response(JSON.stringify({error:'unavailable'}),{status,headers:{'Content-Type':'application/json'}})),/unavailable/);
 await assert.rejects(()=>submitHistoryStep(async()=>({ok:true,redirected:true,headers:new Headers({'Content-Type':'application/json'}),json:async()=>progress()})),/unavailable/);
 await assert.rejects(()=>submitHistoryStep(async()=>new Response('<html>Sign in</html>',{headers:{'Content-Type':'text/html'}})),/unavailable/);
 await assert.rejects(()=>submitHistoryStep(async()=>new Response('{',{headers:{'Content-Type':'application/json'}})));
 await assert.rejects(()=>submitHistoryStep(async()=>{throw Error('network');}),/network/);
});
