import test from 'node:test';
import assert from 'node:assert/strict';
import {isSchedulerAuthorized} from '../lib/market/scheduler-auth.mjs';
test('scheduled import authentication requires a configured non-trivial secret',()=>{
 const secret='a'.repeat(32);
 assert.equal(isSchedulerAuthorized(`Bearer ${secret}`,secret),true);
 for(const header of [null,'',`Bearer ${'b'.repeat(32)}`,'Bearer a','Basic abc',`Bearer ${secret}x`]) assert.equal(isSchedulerAuthorized(header,secret),false);
 assert.equal(isSchedulerAuthorized('Bearer short','short'),false);
 assert.equal(isSchedulerAuthorized(`Bearer ${secret}`,undefined),false);
});
test('only authorized scheduled trading slots can trigger one import',async()=>{
 const {runScheduledImport}=await import('../lib/market/scheduler-runner.mjs'); const secret='a'.repeat(32); let calls=0, claims=0, statuses=[];
 const options={authorization:`Bearer ${secret}`,secret,now:new Date('2026-11-27T14:00:00Z'),calendarLookup:async()=>true,claim:async()=>{claims++;return 'claimed'},run:async()=>{calls++},complete:async(_slot,s)=>statuses.push(s)};
 assert.equal(await runScheduledImport({...options,authorization:null}),401);assert.equal(calls,0);assert.equal(claims,0);
 assert.equal(await runScheduledImport({...options,now:new Date('2026-11-27T14:01:00Z')}),204);assert.equal(claims,0);
 assert.equal(await runScheduledImport({...options,calendarLookup:async()=>false}),204);assert.equal(claims,0);
 assert.equal(await runScheduledImport({...options,calendarLookup:async()=>null}),503);assert.equal(claims,0);
 assert.equal(await runScheduledImport({...options,claim:async()=>'duplicate'}),204);assert.equal(calls,0);
 assert.equal(await runScheduledImport(options),204);assert.equal(calls,1);assert.deepEqual(statuses,['success']);
 assert.equal(await runScheduledImport({...options,run:async()=>{throw Error('network')}}),503);assert.deepEqual(statuses,['success','failed']);
});
