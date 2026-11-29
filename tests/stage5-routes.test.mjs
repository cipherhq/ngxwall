import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function load(path,deps){const source=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{console,URL,encodeURIComponent,process:{env:{CRON_SECRET:'configured-secret'}}})(exports,name=>{if(!(name in deps))throw Error(`Unexpected import ${name}`);return deps[name]});return exports;}
function fixture(){const state={owner:false,authorized:false,paperFail:false,calls:[]};const deps={
 'next/server':{NextResponse:{json:(body,options={})=>({body,...options}),redirect:(url,status)=>({url:String(url),status})}},
 '@/lib/auth/session':{requireOwner:async()=>{if(!state.owner)throw Error('Owner required');return{id:'actual-owner'}}},
 '@/lib/auth/supabase':{appOrigin:()=> 'https://ngxwall.vercel.app'},
 '@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>state.authorized},
 '@/lib/paper/engine':{runPaperJobs:async()=>{state.calls.push('paper');if(state.paperFail)throw Error('private diagnostic');return{status:'processed'}}},
 '@/lib/performance/jobs':{runPerformanceJobs:async()=>{state.calls.push('performance');return{status:'processed'};}},
 '@/lib/reports/runner':{runForecastJob:async(trigger)=>{state.calls.push(`forecast:${trigger}`);return{status:'reported'}}},
 '@/lib/alerts':{emitAlert:async(event)=>{state.calls.push(event);return true}},
 };const request=(options={})=>({method:'GET',headers:new Headers({origin:'https://ngxwall.vercel.app'}),nextUrl:{search:''},text:async()=>'',...options});return{state,deps,request};}
test('Stage 5 scheduler rejects unauthorized, HEAD and query requests before all jobs',async()=>{
 const{state,deps,request}=fixture(),route=load('app/api/internal/stage5/route.ts',deps);
 assert.equal((await route.GET(request())).status,401);state.authorized=true;
 assert.equal((await route.GET(request({method:'HEAD'}))).status,401);
 assert.equal((await route.GET(request({nextUrl:{search:'?force=1'}}))).status,400);assert.deepEqual(state.calls,[]);
 const result=await route.GET(request());assert.equal(result.headers['Cache-Control'],'no-store');assert.deepEqual(state.calls,['paper','forecast:scheduled','performance']);
 state.calls.length=0;state.paperFail=true;assert.equal((await route.GET(request())).status,503);assert.equal(state.calls[0],'paper');assert.equal(state.calls.length,2);assert.equal(state.calls[1].kind,'job_failed');assert.doesNotMatch(JSON.stringify(state.calls),/private diagnostic/);
});
test('Manual paper and Forecast paths enforce actual owner, same origin and empty bounded requests',async()=>{
 for(const name of ['forecast','paper']){const{state,deps,request}=fixture(),route=load(`app/api/internal/${name}/manual/route.ts`,deps);
  await assert.rejects(route.POST(request({method:'POST'})),/Owner required/);state.owner=true;
  assert.equal((await route.POST(request({method:'POST',headers:new Headers({origin:'https://evil.example'})}))).status,403);
  for(const invalid of [{nextUrl:{search:'?actor=other'}},{text:async()=>'{"prompt":"spend more"}'}])assert.equal((await route.POST(request({method:'POST',...invalid}))).status,400);
  assert.deepEqual(state.calls,[]);const result=await route.POST(request({method:'POST'}));assert.equal(result.status,303);assert.match(result.url,name==='forecast'?/\/forecast\?state=reported$/:/\/paper\/setup\?state=processed$/);assert.equal(state.calls[0],name==='forecast'?'forecast:manual':'paper');
 }
});
test('Paper failure reports a failed operation without publishing private diagnostics',async()=>{
 const{state,deps,request}=fixture();state.owner=true;state.paperFail=true;const route=load('app/api/internal/paper/manual/route.ts',deps);const r=await route.POST(request({method:'POST'}));assert.match(r.url,/state=failed$/);assert.equal(state.calls[1].kind,'job_failed');assert.doesNotMatch(state.calls[1].detail,/private diagnostic/);
});
