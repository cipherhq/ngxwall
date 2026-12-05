import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

function fixture({pending=true,registrationError=false}={}) {
 let steps=0, registrations=0;
 const query={select(){return this},is(key,value){assert.equal(key,'run_id');assert.equal(value,null);return this},in(key,values){assert.equal(key,'status');assert.equal(values.join(','),'pending,running');return this},async limit(){return {data:pending?[{trade_date:'2026-12-03'}]:[],error:null}}};
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>({rpc:async name=>{assert.equal(name,'market_register_late_history');registrations++;return {data:true,error:registrationError?{}:null}},from:name=>{assert.equal(name,'market_history_targets');return query}})},'./history-backfill':{resumeHistoryBackfill:async options=>{assert.equal(options.lateOnly,true);steps++}}};
 const source=ts.transpileModule(readFileSync(new URL('../lib/market/late-history.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{Error})(exports,name=>deps[name]);
 return {run:exports.runLateHistory,counts:()=>({steps,registrations})};
}

test('late recovery runs at most one historical step only when late work exists',async()=>{
 const busy=fixture();await busy.run();assert.equal(busy.counts().steps,1);
 const empty=fixture({pending:false});await empty.run();assert.equal(empty.counts().steps,0);
 const failed=fixture({registrationError:true});await assert.rejects(failed.run(),/registration unavailable/);assert.equal(failed.counts().steps,0);
});
