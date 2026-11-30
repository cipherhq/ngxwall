import test from 'node:test';
import assert from 'node:assert/strict';
import {runHistoryStep} from '../lib/market/history-runner.mjs';
function setup(step='summary'){
 const calls=[];const target={trade_date:'2026-09-01',step,lease_token:'claim'};
 return {calls,ops:{claim:async()=>target,summary:async()=>{calls.push('summary');},shares:async()=>{calls.push('shares');},import:async()=>{calls.push('import');return 146;},fail:async(t,reason)=>{calls.push(['fail',t.trade_date,reason]);}}};
}
test('bounded invocation performs exactly one durable document/import step',async()=>{
 for(const step of ['summary','shares','import']) {const {calls,ops}=setup(step);const result=await runHistoryStep(ops);assert.deepEqual(calls,[step]);assert.equal(result.status,step==='import'?'loaded':'advanced');}
});
test('SQL backoff/live oldest claim cannot be overtaken by runner',async()=>{
 const {calls,ops}=setup();ops.claim=async()=>null;assert.deepEqual(await runHistoryStep(ops),{status:'idle'});assert.deepEqual(calls,[]);
});
test('admission denial defers without another request or inner retry',async()=>{
 const {calls,ops}=setup();ops.summary=async()=>{calls.push('admit');throw new Error('deferred');};
 assert.equal((await runHistoryStep(ops)).status,'deferred');assert.deepEqual(calls,['admit',['fail','2026-09-01','deferred']]);
});
test('network error records one durable failure and never loops',async()=>{
 const {calls,ops}=setup();ops.summary=async()=>{calls.push('request');throw new Error('request_failed');};
 assert.equal((await runHistoryStep(ops)).reason,'request_failed');assert.deepEqual(calls,['request',['fail','2026-09-01','request_failed']]);
});
test('unknown exception is bounded and raw data cannot enter progress reason',async()=>{
 const {calls,ops}=setup();ops.summary=async()=>{throw new Error('private source content');};
 assert.equal((await runHistoryStep(ops)).reason,'invalid_document');assert.deepEqual(calls,[['fail','2026-09-01','invalid_document']]);
});
test('a stale claim cannot claim recovery when fenced failure persistence rejects',async()=>{
 const {ops}=setup();ops.summary=async()=>{throw new Error('request_failed');};ops.fail=async()=>{throw new Error('fence rejected');};
 await assert.rejects(()=>runHistoryStep(ops),/fence rejected/);
});
