import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync}from'node:fs';
import{classifyRequest}from'../lib/rate-limit/policy.mjs';
const origin='https://synthetic.test';
function fixture(changes={}){
 const calls={owner:0,start:[],resume:0,daily:0,read:0};
 const progress={activated:true,pending:3,collectionEnabled:true};
 const source=readFileSync(new URL('../app/api/internal/ngx-history/recovery/route.ts',import.meta.url),'utf8');
 const exports={};const mock={
  'next/server':{NextResponse:{json:(v,o={})=>new Response(JSON.stringify(v),{...o,headers:{'Content-Type':'application/json',...o.headers}}),redirect:(url,status)=>new Response(null,{status,headers:{Location:String(url)}})}},
  '@/lib/auth/session':{requireOwner:async()=>{calls.owner++;if(changes.denied)throw Error('Owner required');return{id:'synthetic-owner'};}},
  '@/lib/auth/supabase':{appOrigin:()=>origin},
  '@/lib/market/daily-continuation':{resumeDailyNgx:async()=>{calls.daily++;return changes.daily??false;}},
  '@/lib/market/history-recovery':{startHistoryRecovery:async id=>{calls.start.push(id);},resumeHistoryRecovery:async()=>{calls.resume++;if(changes.error)throw Error('fenced failure');},recoveryOwnerProgress:async()=>{calls.read++;return{...progress,...changes.progress};}},
 };
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(Object.hasOwn(mock,name),name);return mock[name];},Response,URL,console:{error:()=>{}}});
 const post=(body='action=resume',opts={})=>{const req=new Request(origin+'/api/internal/ngx-history/recovery'+(opts.search||''),{method:'POST',headers:{Origin:origin,Accept:'application/json',...opts.headers},body});Object.defineProperty(req,'nextUrl',{value:new URL(req.url)});return exports.POST(req);};
 return{calls,exports,post};
}
test('recovery ownerPOST repeats authorization, preservesmax60, strictOrigin/body and genericfailclosedproxywritequota',async()=>{
 const f=fixture();assert.equal(f.exports.maxDuration,60);assert.equal(f.exports.GET,undefined);assert.equal(classifyRequest('/api/internal/ngx-history/recovery','POST',false).write,true);
 for(const [body,opts,status]of[['action=resume',{headers:{Origin:'https://other.test'}},403],['action=start',{},400],['action=reset',{},400],['action=resume',{search:'?reset=true'},400],['x'.repeat(33),{},400]]){
  const r=await f.post(body,opts);assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');
 }
 assert.equal(f.calls.owner,5);assert.equal(f.calls.resume,0);assert.deepEqual(f.calls.start,[]);
 const denied=fixture({denied:true});await assert.rejects(()=>denied.post(),/Owner/);assert.equal(denied.calls.resume,0);
});
test('explicit formStart usescurrentowner once, no workfromread; dailypriority and terminal/Stop guards preserve noextra recovery work',async()=>{
 const f=fixture();const r=await f.post('action=start',{headers:{Accept:'text/html'}});assert.equal(r.status,303);assert.deepEqual(f.calls.start,['synthetic-owner']);assert.equal(f.calls.resume,0);assert.equal(f.calls.daily,0);
 const normal=fixture();assert.equal((await normal.post()).status,200);assert.equal(normal.calls.daily,1);assert.equal(normal.calls.resume,1);assert.equal(normal.calls.owner,1);
 const daily=fixture({daily:true});await daily.post();assert.equal(daily.calls.resume,0);
 for(const progress of [{activated:false},{collectionEnabled:false},{pending:0}]){const g=fixture({progress});const response=await g.post();assert.equal(response.status,progress.pending===0?200:409);assert.equal(g.calls.resume,0);}
 const failure=fixture({error:true});assert.equal((await failure.post()).status,503);assert.equal(failure.calls.resume,1);
});
