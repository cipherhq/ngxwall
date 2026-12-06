import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

function fixture({pending=true,registrationError=false,trading=true,publication=false,calendarError=false}={}) {
 let steps=0, registrations=0,checks=0;
 const query={select(){return this},is(key,value){assert.equal(key,'run_id');assert.equal(value,null);return this},in(key,values){assert.equal(key,'status');assert.equal(values.join(','),'pending,running');return this},async limit(){return {data:pending?[{trade_date:'2026-12-03'}]:[],error:null}}};
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>({rpc:async name=>{assert.equal(name,'market_register_late_history');registrations++;return {data:true,error:registrationError?{}:null}},from:name=>{if(name==='market_calendar')return {select(){return this},eq(){return this},async maybeSingle(){return {data:calendarError?null:{is_trading_day:trading},error:calendarError?{}:null}}};assert.equal(name,'market_history_targets');return query}})},'./validation.mjs':{watDate:()=> '2026-12-06'},'./publication-runner':{runPublicationCheck:async()=>{checks++;return publication}},'./history-backfill':{resumeHistoryBackfill:async options=>{assert.equal(options.lateOnly,true);steps++}}};
 const source=ts.transpileModule(readFileSync(new URL('../lib/market/late-history.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{Error})(exports,name=>deps[name]);
 return {run:exports.runLateHistory,counts:()=>({steps,registrations,checks})};
}

test('late recovery runs at most one historical step only when late work exists',async()=>{
 const busy=fixture();await busy.run();assert.equal(busy.counts().steps,1);
 const empty=fixture({pending:false});await empty.run();assert.equal(empty.counts().steps,0);
 const failed=fixture({registrationError:true});await assert.rejects(failed.run(),/registration unavailable/);assert.equal(failed.counts().steps,0);
});

test('closed day performs one check and defers history only after an admitted response',async()=>{
 const checked=fixture({trading:false,publication:true});await checked.run();assert.deepEqual(checked.counts(),{steps:0,registrations:0,checks:1});
 const noCheck=fixture({trading:false,publication:false});await noCheck.run();assert.deepEqual(noCheck.counts(),{steps:1,registrations:1,checks:1});
 const weekday=fixture({trading:true});await weekday.run();assert.deepEqual(weekday.counts(),{steps:1,registrations:1,checks:0});
 const badCalendar=fixture({calendarError:true});await assert.rejects(badCalendar.run(),/calendar unavailable/);assert.deepEqual(badCalendar.counts(),{steps:0,registrations:0,checks:0});
});
