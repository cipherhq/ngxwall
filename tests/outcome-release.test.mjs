import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function load(path,deps){const source=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{console,URL,Promise})(exports,name=>{if(!(name in deps))throw Error(`Unexpected import ${name}`);return deps[name];});return exports;}
test('disabled outcome release keeps authentication and prevents every outcome RPC',async()=>{
 let allowed=true,auth=0,rpcs=0;
 const deps={'server-only':{},'next/cache':{unstable_noStore:()=>{}},'./release':{OUTCOMES_ENABLED:false},'@/lib/auth/session':{requireUser:async()=>{auth++;if(!allowed)throw Error('Sign in required');return{id:'actual-user'};}},'@/lib/auth/supabase':{adminClient:()=>{rpcs++;throw Error('Disabled release reached database');}},'./policy.mjs':{OUTCOME_POLICY_VERSION:'test',exactDecimal:()=>{throw Error('unexpected parse');},exactMinorMoney:()=>{throw Error('unexpected parse');},metricCount:()=>{throw Error('unexpected parse');}}};
 const jobs=load('lib/outcomes/jobs.ts',deps),queries=load('lib/outcomes/queries.ts',deps);
 assert.equal((await jobs.runOutcomeJobs()).processed,0);
 const score=await queries.getOutcomeScorecard(),veto=await queries.getVetoState();
 assert.equal(score.unavailable,true);assert.equal(veto.unavailable,true);assert.equal(score.targetHitRate,null);assert.equal(veto.netPnl,null);assert.equal(rpcs,0);assert.equal(auth,2);
 allowed=false;await assert.rejects(queries.getOutcomeScorecard(),/Sign in required/);await assert.rejects(queries.getVetoState(),/Sign in required/);assert.equal(rpcs,0);
});
