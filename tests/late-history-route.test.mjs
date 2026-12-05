import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

function fixture(instant,{enabled=true,authorized=true}={}){
 let late=0,normal=0;
 class Clock extends Date {constructor(...args){super(...(args.length?args:[instant]))}static now(){return Date.parse(instant)}}
 class Response {constructor(body,init){this.body=body;this.status=init.status}}
 const deps={'next/server':{NextResponse:Response},'@/lib/auth/supabase':{adminClient:()=>({from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{enabled},error:null})})})},'@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>authorized},'@/lib/market/dec1-evening-runner':{dec1EveningInertTick:()=>false,runDec1EveningRecovery:async()=>{normal++;return false}},'@/lib/market/late-history':{runLateHistory:async()=>{late++}},'@/lib/market/publication-runner':{runPublicationCheck:async()=>{normal++;return false}},'@/lib/market/scheduler-runner.mjs':{runScheduledImport:async()=>204},'@/lib/market/official-parser.mjs':{officialSummaryUrl:()=>''},'@/lib/alerts':{emitAlert:async()=>true}};
 const source=ts.transpileModule(readFileSync(new URL('../app/api/internal/ngx-eod/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{Date:Clock,process:{env:{}},Error})(exports,name=>deps[name]);
 return {run:()=>exports.GET({headers:{get:()=>null},nextUrl:{search:''}}),counts:()=>({late,normal})};
}

test('only an authorized late tick with collection enabled runs the bounded worker',async()=>{
 const active=fixture('2026-12-05T15:37:00Z');assert.equal((await active.run()).status,204);assert.equal(active.counts().late,1);assert.equal(active.counts().normal,0);
 const stopped=fixture('2026-12-05T15:37:00Z',{enabled:false});assert.equal((await stopped.run()).status,204);assert.equal(stopped.counts().late,0);
 const unauthorized=fixture('2026-12-05T15:37:00Z',{authorized:false});assert.equal((await unauthorized.run()).status,401);assert.equal(unauthorized.counts().late,0);
});
