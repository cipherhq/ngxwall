import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {classifyRequest} from '../lib/rate-limit/policy.mjs';
function actions(state){
 const source=ts.transpileModule(readFileSync(new URL('../app/(protected)/portfolio/actions.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const deps={'next/headers':{headers:async()=>new Headers(state.origin?{origin:state.origin}:{})},'next/navigation':{redirect:url=>{throw Object.assign(Error('redirect'),{url});}},'@/lib/auth/session':{requireUser:async()=>{if(!state.allowed)throw Error('Sign in required');return{id:'verified-user'};}},'@/lib/auth/supabase':{appOrigin:()=> 'https://app.test'},'@/lib/portfolio/admin':Object.fromEntries(['saveHolding','saveCash','saveGoal','captureGoalValue'].map(name=>[name,async input=>{state.calls.push({name,input});if(state.fail)throw Error('private balance secret');}]))};
 const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{})(exports,name=>{if(!(name in deps))throw Error('Unexpected dependency '+name);return deps[name];});return exports;
}
const form=fields=>{const f=new FormData();for(const [k,v]of Object.entries(fields))f.set(k,v);return f;};
async function redirected(promise){try{await promise;assert.fail('Expected redirect');}catch(e){assert.equal(typeof e.url,'string');return e.url;}}
test('personal forms retain authentication, origin and strict fields without a caller actor',async()=>{
 const state={allowed:false,origin:'https://app.test',calls:[],fail:false},a=actions(state);
 const holding={symbol:'ZENITHBANK',quantity:'12',totalCost:'1234.56',asOf:'2026-11-27',expectedRevision:''};
 await assert.rejects(a.recordHolding(form(holding)),/Sign in required/);
 state.allowed=true;state.origin='https://evil.test';assert.equal(await redirected(a.recordHolding(form(holding))),'/portfolio?state=failed');assert.equal(state.calls.length,0);
 state.origin='https://app.test';assert.equal(await redirected(a.recordHolding(form({...holding,user_id:'other-user'}))),'/portfolio?state=failed');assert.equal(state.calls.length,0);
 const duplicated=form(holding);duplicated.append('quantity','1000');assert.equal(await redirected(a.recordHolding(duplicated)),'/portfolio?state=failed');
 assert.equal(await redirected(a.recordHolding(form(holding))),'/portfolio?state=saved');assert.deepEqual(JSON.parse(JSON.stringify(state.calls[0])),{name:'saveHolding',input:{...holding,expectedRevision:null}});
 state.fail=true;assert.equal(await redirected(a.recordHolding(form(holding))),'/portfolio?state=failed');
});
test('cash, goal and snapshot actions preserve exact values and both snapshot fences',async()=>{
 const state={allowed:true,origin:'https://app.test',calls:[],fail:false},a=actions(state);
 assert.equal(await redirected(a.recordCash(form({amount:'999999999999999.99',asOf:'2026-11-27',expectedRevision:'current-cash'}))),'/portfolio?state=saved');assert.equal(state.calls[0].input.amount,'999999999999999.99');
 const goal={startValue:'100.00',targetValue:'200.00',startDate:'2026-11-01',endDate:'2027-11-01',expectedRevision:'current-goal'};
 assert.equal(await redirected(a.recordGoal(form(goal))),'/goal?state=saved');assert.equal(state.calls[1].input.expectedRevision,'current-goal');
 assert.equal(await redirected(a.recordCurrentValue(form({expectedGoalRevision:'current-goal',expectedSnapshotRevision:'current-snapshot'}))),'/goal?state=captured');assert.equal(state.calls[2].input.expectedSnapshotRevision,'current-snapshot');
 const before=state.calls.length;assert.equal(await redirected(a.recordCurrentValue(form({expectedGoalRevision:'current-goal'}))),'/goal?state=failed');assert.equal(state.calls.length,before);
 for(const path of ['/portfolio','/goal'])assert.equal(classifyRequest(path,'POST',false).write,true);
});
