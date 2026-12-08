import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {reportCandidateSlot} from '../lib/reports/policy.mjs';
function load(path,deps,globals={}){const source=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{console,URL,encodeURIComponent,process:{env:{CRON_SECRET:'configured-secret'}},...globals})(exports,name=>{if(!(name in deps))throw Error(`Unexpected import ${name}`);return deps[name]});return exports;}
function fixture(){const state={owner:false,authorized:false,paperFail:false,dailyFail:false,now:Date.parse('2026-11-30T08:15:00Z'),forecastDeadline:null,calls:[]};const deps={
 'next/server':{NextResponse:{json:(body,options={})=>({body,status:200,...options}),redirect:(url,status)=>({url:String(url),status})}},
 '@/lib/auth/session':{requireOwner:async()=>{if(!state.owner)throw Error('Owner required');return{id:'actual-owner'}}},
 '@/lib/auth/supabase':{appOrigin:()=> 'https://ngxwall.vercel.app'},
 '@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>state.authorized},
 '@/lib/market/daily-continuation':{resumeDailyNgx:async()=>{state.calls.push('daily');state.now+=30000;if(state.dailyFail)throw Error('private daily diagnostic');return state.dailyWork!==false;}},
 '@/lib/market/publication-runner':{runPublicationCheck:async()=>{state.calls.push('publication');return true;}},
 '@/lib/market-strip/runner':{runDailyStrip:async deadline=>{state.stripDeadline=deadline;return [];}},
 '@/lib/paper/engine':{runPaperJobs:async()=>{state.calls.push('paper');if(state.paperFail)throw Error('private diagnostic');return{status:'processed'}}},
 '@/lib/performance/jobs':{runPerformanceJobs:async()=>{state.calls.push('performance');return{status:'processed'};}},
 '@/lib/reports/policy.mjs':{reportCandidateSlot},
 '@/lib/reports/runner':{runForecastJob:async(trigger,deadline)=>{state.forecastDeadline=deadline;state.calls.push(`forecast:${trigger}`);return{status:'reported'}}},
 '@/lib/alerts':{emitAlert:async(event)=>{state.calls.push(event);return true}},
 };const request=(options={})=>({method:'GET',headers:new Headers({origin:'https://ngxwall.vercel.app'}),nextUrl:{search:''},text:async()=>'',...options});class Clock extends Date{constructor(...args){super(...(args.length?args:[state.now]));}static now(){return state.now;}}return{state,deps,request,Clock};}
test('Stage 5 scheduler rejects unauthorized, HEAD and query requests before all jobs',async()=>{
 const{state,deps,request,Clock}=fixture(),route=load('app/api/internal/stage5/route.ts',deps,{Date:Clock});
 assert.equal((await route.GET(request())).status,401);state.authorized=true;
 assert.equal((await route.GET(request({method:'HEAD'}))).status,401);
 assert.equal((await route.GET(request({nextUrl:{search:'?force=1'}}))).status,400);assert.deepEqual(state.calls,[]);
 const result=await route.GET(request());assert.equal(result.headers['Cache-Control'],'no-store');assert.deepEqual(state.calls,['daily','paper','performance']);
 state.calls.length=0;state.paperFail=true;assert.equal((await route.GET(request())).status,503);assert.equal(state.calls[0],'daily');assert.equal(state.calls[1],'paper');assert.equal(state.calls.length,3);assert.equal(state.calls[2].kind,'job_failed');assert.doesNotMatch(JSON.stringify(state.calls),/private diagnostic/);
});
test('only non-report ticks coalesce a current lookup after existing positive/import work has priority',async()=>{
 const{state,deps,request,Clock}=fixture();state.authorized=true;state.dailyWork=false;state.now=Date.parse('2026-12-01T18:15:00Z');const route=load('app/api/internal/stage5/route.ts',deps,{Date:Clock});assert.equal((await route.GET(request())).status,200);assert.deepEqual(state.calls,['daily','publication','paper','performance']);
 state.calls=[];state.dailyWork=true;state.now=Date.parse('2026-12-01T18:30:00Z');await route.GET(request());assert.deepEqual(state.calls,['daily','paper','performance']);state.calls=[];state.dailyWork=false;state.now=Date.parse('2026-12-01T20:00:00Z');await route.GET(request());assert.deepEqual(state.calls,['forecast:scheduled']);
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

test('maintenance ticks resume daily first, preserve entry bounds and never dispatch Forecast or history',async()=>{
 const {state,deps,request,Clock}=fixture();state.authorized=true;
 const startedAt=state.now;
 const route=load('app/api/internal/stage5/route.ts',deps,{Date:Clock});
 assert.equal(route.maxDuration,60);const result=await route.GET(request());assert.equal(result.status,200);
 assert.deepEqual(state.calls,['daily','paper','performance']);
 assert.equal(result.body.forecast,null);assert.equal(state.forecastDeadline,null);assert.equal(state.stripDeadline,startedAt+45000);assert.equal(state.now,startedAt+30000);
 assert.equal(state.calls.some(call=>typeof call==='string'&&call.includes('history')),false);
 // The loader rejects any undeclared dependency: history start/resume imports
 // cannot silently enter the standing scheduled dispatch.
 state.calls=[];state.dailyFail=true;assert.equal((await route.GET(request())).status,503);
 assert.equal(state.calls[0],'daily');assert.equal(state.calls.length,2);assert.equal(state.calls[1].kind,'job_failed');
 assert.equal(state.calls.includes('paper'),false);assert.doesNotMatch(JSON.stringify(state.calls),/private daily diagnostic/);
});


test('every candidate report outcome defers all maintenance and retains original entry deadline',async()=>{
 for(const status of ['reported','invalid','unverified','uncertain','skipped','paused','unavailable']){
  const{state,deps,request,Clock}=fixture();state.authorized=true;state.now=Date.parse('2026-11-30T16:15:00Z');
  deps['@/lib/reports/runner'].runForecastJob=async(trigger,deadline)=>{state.calls.push(`forecast:${trigger}`);state.forecastDeadline=deadline;return{status,count:0};};
  deps['@/lib/market-strip/runner'].runDailyStrip=async()=>{throw Error('Strip must not start in a report tick');};
  const route=load('app/api/internal/stage5/route.ts',deps,{Date:Clock}),response=await route.GET(request());
  assert.deepEqual(state.calls,['forecast:scheduled']);assert.equal(response.body.forecast.status,status);assert.equal(response.body.paper,null);assert.equal(response.body.performance,null);assert.equal(response.body.strip.length,0);assert.equal(state.forecastDeadline,state.now+55000);
 }
});

test('unexpected report dispatch failure never falls through to paper or source work',async()=>{
 const{state,deps,request,Clock}=fixture();state.authorized=true;state.now=Date.parse('2026-11-30T08:00:00Z');
 deps['@/lib/reports/runner'].runForecastJob=async()=>{throw Error('private generation failure');};
 const response=await load('app/api/internal/stage5/route.ts',deps,{Date:Clock}).GET(request());
 assert.equal(response.status,503);assert.equal(state.calls.length,1);assert.equal(state.calls[0].kind,'job_failed');assert.doesNotMatch(JSON.stringify(response)+JSON.stringify(state.calls),/private generation failure/);
});
test('21:40 WAT processes paper only before approval reconciliation ends',async()=>{
 const{state,deps,request,Clock}=fixture(),route=load('app/api/internal/stage5/route.ts',deps,{Date:Clock});
 state.authorized=true;state.now=Date.parse('2026-12-08T20:40:00Z');
 assert.equal((await route.GET(request())).status,200);
 assert.deepEqual(state.calls,['paper']);assert.equal(state.stripDeadline,undefined);
});
