import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {reportCandidateSlot} from '../lib/reports/policy.mjs';
import {forecastFixture} from './helpers/forecast-fixture.mjs';

function fixture(preludeMs=0){
 const clock={now:Date.parse('2026-11-29T20:00:00Z')};
 const runner=forecastFixture(clock),events=[];
 const deps={
  'next/server':{NextResponse:{json:(body,options={})=>({body,...options})}},
  '@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>true},
  '@/lib/market/daily-continuation':{resumeDailyNgx:async()=>{events.push('daily');clock.now+=preludeMs;return false;}},
  '@/lib/paper/engine':{runPaperJobs:async()=>{events.push('paper');return{status:'completed'};}},
  '@/lib/reports/runner':runner.m,
  '@/lib/reports/policy.mjs':{reportCandidateSlot},
  '@/lib/market-strip/runner':{runDailyStrip:async()=>[]},
  '@/lib/market/publication-runner':{runPublicationCheck:async()=>false},
  '@/lib/performance/jobs':{runPerformanceJobs:async()=>({status:'completed'})},
  '@/lib/alerts':{emitAlert:async event=>{events.push(event);return true;}},
 };
 class Clock extends Date{constructor(...args){super(...(args.length?args:[clock.now]));}static now(){return clock.now;}}
 const source=ts.transpileModule(readFileSync(new URL('../app/api/internal/stage5/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};
 runInNewContext(`(function(exports,require){${source}\n})`,{Date:Clock,console,process:{env:{CRON_SECRET:'synthetic'}}})(exports,name=>{if(!(name in deps))throw Error(`Unexpected dependency ${name}`);return deps[name]});
 return{runner,events,clock,GET:()=>exports.GET({method:'GET',headers:new Headers(),nextUrl:{search:''}})};
}

test('combined scheduled route and real runner publish a cited news-only synthetic report without inventing stock actions',async()=>{
 const f=fixture();const response=await f.GET();assert.equal(response.body.forecast.status,'reported');
 const calls=f.runner.s.calls;
 assert.deepEqual(calls.filter(c=>['forecast_reserve','provider','forecast_settle_checked_numeric'].includes(c.name)).map(c=>c.name),['forecast_reserve','provider','forecast_settle_checked_numeric']);
 const settlement=calls.find(c=>c.name==='forecast_settle_checked_numeric');
 for(const section of ['buyNow','trim','sellWatch','hold'])assert.equal(settlement.args.p_content[section].length,0);
 assert.equal(f.runner.s.alerts.length,0);
});

test('due report bypasses a slow maintenance prelude without renewing its original deadline or lowering admission',async()=>{
 const f=fixture(30000),startedAt=f.clock.now;const response=await f.GET();assert.equal(response.body.forecast.status,'reported');
 assert.deepEqual(f.events,[]);assert.equal(f.clock.now,startedAt);
 const dispatched=f.runner.s.calls.find(c=>c.name==='provider');assert.equal(dispatched.request.deadlineAt,startedAt+55000);
 assert.equal(f.runner.s.calls.filter(c=>c.name==='forecast_reserve').length,1);assert.equal(f.runner.s.calls.filter(c=>c.name==='forecast_settle_checked_numeric').length,1);assert.equal(f.runner.s.alerts.length,0);
});

test('genuinely slow report preflight retains the unchanged admission guard without paid dispatch',async()=>{
 const f=fixture();const original=f.runner.s.calls.push.bind(f.runner.s.calls);
 f.runner.s.calls.push=call=>{if(call.name==='llm_expire_uncertain')f.clock.now+=8000;return original(call);};
 const response=await f.GET();assert.equal(response.body.forecast.status,'unavailable');assert.deepEqual(f.events,[]);
 assert.equal(f.runner.s.calls.some(c=>['forecast_reserve','provider','llm_settle_unverified_max'].includes(c.name)),false);assert.equal(f.runner.s.alerts.length,1);
});
