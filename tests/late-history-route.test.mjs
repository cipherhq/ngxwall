import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

function fixture(instant,{enabled=true,authorized=true,route='ngx-late-history',query=''}={}){
 let late=0,normal=0;
 class Clock extends Date {constructor(...args){super(...(args.length?args:[instant]))}static now(){return Date.parse(instant)}}
 class Response {constructor(body,init){this.body=body;this.status=init.status}}
 const deps={'next/server':{NextResponse:Response},'@/lib/auth/supabase':{adminClient:()=>({from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{enabled,is_trading_day:true},error:null})})})},'@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>authorized},'@/lib/market/dec1-evening-runner':{dec1EveningInertTick:()=>false,runDec1EveningRecovery:async()=>false},'@/lib/market/late-history':{runLateHistory:async()=>{late++}},'@/lib/market/publication-runner':{runPublicationCheck:async()=>{normal++;return false}},'@/lib/market/scheduler-runner.mjs':{runScheduledImport:async()=>204},'@/lib/market/official-parser.mjs':{officialSummaryUrl:()=>''},'@/lib/alerts':{emitAlert:async()=>true}};
 const source=ts.transpileModule(readFileSync(new URL(`../app/api/internal/${route}/route.ts`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{Date:Clock,process:{env:{}},Error})(exports,name=>deps[name]);
 return {run:()=>exports.GET({headers:{get:()=>null},nextUrl:{search:query}}),counts:()=>({late,normal})};
}

test('only an authorized late tick with collection enabled runs the bounded worker',async()=>{
 const active=fixture('2026-12-05T15:37:00Z');assert.equal((await active.run()).status,204);assert.equal(active.counts().late,1);assert.equal(active.counts().normal,0);
 const stopped=fixture('2026-12-05T15:37:00Z',{enabled:false});assert.equal((await stopped.run()).status,204);assert.equal(stopped.counts().late,0);
 const unauthorized=fixture('2026-12-05T15:37:00Z',{authorized:false});assert.equal((await unauthorized.run()).status,401);assert.equal(unauthorized.counts().late,0);
 const delayed=fixture('2026-12-05T15:38:00Z');assert.equal((await delayed.run()).status,204);assert.deepEqual(delayed.counts(),{late:1,normal:0});
 const daily=fixture('2026-12-05T15:38:00Z',{route:'ngx-eod'});assert.equal((await daily.run()).status,204);assert.deepEqual(daily.counts(),{late:0,normal:1});
 const outside=fixture('2026-12-05T20:31:00Z');assert.equal((await outside.run()).status,204);assert.equal(outside.counts().late,0);
 const badQuery=fixture('2026-12-05T15:37:00Z',{query:'?date=2026-12-03'});assert.equal((await badQuery.run()).status,400);assert.equal(badQuery.counts().late,0);
});
