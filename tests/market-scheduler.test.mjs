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
test('scheduler distinguishes failure, no session, retries, and delayed delivery',async()=>{
 const {runScheduledImport}=await import('../lib/market/scheduler-runner.mjs'); const secret='a'.repeat(32); let calls=0, claims=0, statuses=[];
 const options={authorization:`Bearer ${secret}`,secret,now:new Date('2026-11-27T15:30:00Z'),calendarLookup:async()=>true,claim:async()=>{claims++;return 'lease-token'},run:async()=>{calls++},complete:async(_slot,_token,s)=>{statuses.push(s);return true}};
 assert.equal(await runScheduledImport({...options,authorization:null}),401);assert.equal(calls,0);assert.equal(claims,0);
 assert.equal(await runScheduledImport({...options,now:new Date('2026-11-27T15:45:00Z')}),204);assert.equal(calls,1);
 assert.equal(await runScheduledImport({...options,now:new Date('2026-11-27T18:30:00Z')}),503);
 assert.equal(await runScheduledImport({...options,calendarLookup:async()=>false}),204);assert.deepEqual(statuses,['no_session']);
 assert.equal(await runScheduledImport({...options,calendarLookup:async()=>null}),503);assert.deepEqual(statuses,['no_session','failed']);
 assert.equal(await runScheduledImport({...options,claim:async()=>null}),204);
 assert.equal(await runScheduledImport(options),204);assert.equal(calls,2);
 assert.equal(await runScheduledImport({...options,run:async()=> 'no_session'}),204);assert.deepEqual(statuses,['no_session','failed','no_session']);
 assert.equal(await runScheduledImport({...options,run:async()=>{throw Error('network')}}),503);assert.deepEqual(statuses,['no_session','failed','no_session','failed']);
});
