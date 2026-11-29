import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function load(path,deps){const source=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{console,URL,Promise})(exports,name=>{if(!(name in deps))throw Error(`Unexpected import ${name}`);return deps[name];});return exports;}
test('manual analytics requires owner and same origin, rejects any body/query without processing',async()=>{
 const state={owner:false,calls:0,fail:false,alerts:[]};const deps={
 'next/server':{NextResponse:{json:(body,options={})=>({body,...options}),redirect:(url,status)=>({url:String(url),status})}},
 '@/lib/auth/session':{requireOwner:async()=>{if(!state.owner)throw Error('Owner required');return{id:'actual-owner'};}},
 '@/lib/auth/supabase':{appOrigin:()=> 'https://app.test'},
 '@/lib/performance/jobs':{runPerformanceJobs:async()=>{state.calls++;if(state.fail)throw Error('private user secret');return{};}},
 '@/lib/alerts':{emitAlert:async value=>{state.alerts.push(value);return true;}},
 };const route=load('app/api/internal/performance/manual/route.ts',deps);
 const req=(options={})=>({headers:new Headers({origin:'https://app.test'}),nextUrl:{search:''},body:null,...options});
 await assert.rejects(route.POST(req()),/Owner required/);state.owner=true;
 assert.equal((await route.POST(req({headers:new Headers({origin:'https://evil.test'})}))).status,403);
 assert.equal((await route.POST(req({nextUrl:{search:'?actor=other&force=true'}}))).status,400);
 const body=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('{"actor":"other"}'));c.close();}});
 assert.equal((await route.POST(req({body}))).status,400);assert.equal(state.calls,0);
 const emptyRequest=new Request('https://app.test',{method:'POST',body:''});const ok=await route.POST(req({body:emptyRequest.body}));assert.equal(ok.status,303);assert.match(ok.url,/\/paper\/benchmarks\?state=processed$/);assert.equal(state.calls,1);
 state.fail=true;const failed=await route.POST(req());assert.match(failed.url,/state=failed$/);assert.equal(state.alerts.length,1);assert.equal(state.alerts[0].kind,'job_failed');assert.doesNotMatch(JSON.stringify(state.alerts),/private user secret|actor|service.role/);
});
test('stored performance coordinator isolates independent engines and never calls a model or import',async()=>{
 const calls=[];let fail=false;const core=load('lib/performance/jobs.ts',{'server-only':{},'@/lib/outcomes/jobs':{runOutcomeJobs:async()=>{calls.push('outcomes');if(fail)throw Error('redacted');return{processed:2};}},'@/lib/race/jobs':{runRaceJobs:async()=>{calls.push('race');return{written:1};}}});
 const result=await core.runPerformanceJobs();assert.equal(result.outcomes.processed,2);assert.equal(result.race.written,1);assert.deepEqual(calls,['outcomes','race']);
 fail=true;calls.length=0;await assert.rejects(core.runPerformanceJobs(),/Performance processing unavailable/);assert.deepEqual(calls,['outcomes','race']);
});
