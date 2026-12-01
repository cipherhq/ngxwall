import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync}from'node:fs';import{createHash}from'node:crypto';
import{classifyRequest}from'../lib/rate-limit/policy.mjs';
const origin='https://synthetic.test',hash=b=>createHash('sha256').update(b).digest('hex');
class NextResponse extends Response{static json(value,options={}){return new NextResponse(JSON.stringify(value),{...options,headers:{'Content-Type':'application/json',...options.headers}});}}
function load(path,mocks,globals={}){const exports={};vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];},Response,URL,Uint8Array,Buffer,TextDecoder,ReadableStream,Date,console:{error(){}},...globals});return exports;}
function request(path,body,headers={}){const r=new Request(origin+path,{...(body!==undefined?{method:'POST',body}:{}),headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded',...headers}});Object.defineProperty(r,'nextUrl',{value:new URL(r.url)});return r;}
function postFixture(options={}){
 const calls={owner:0,rpc:[],run:0,read:0,deadlines:[]};let now=100000;class Clock extends Date{static now(){return now;}}const progress={activated:true,enabled:true,collectionEnabled:true,pending:7,...options.progress};
 const mocks={'next/server':{NextResponse},'@/lib/auth/session':{requireOwner:async()=>{calls.owner++;now+=options.authDelay||0;if(options.denied)throw Error('Owner required');return{id:'synthetic-owner'};}},'@/lib/auth/supabase':{appOrigin:()=>origin,adminClient:()=>({rpc:async(name,args)=>{calls.rpc.push({name,args});return{error:options.rpcError?{}:null};}})},'@/lib/fundamentals/progress':{primaryOwnerProgress:async()=>{calls.read++;now+=options.progressDelay||0;if(options.progressError)throw Error('Read unavailable');return progress;}},'@/lib/fundamentals/runtime':{runPrimaryStep:async deadline=>{calls.deadlines.push(deadline);calls.run++;if(options.runError)throw Error('Unavailable');}}};
 const exports=load('../app/api/internal/fundamentals/primary/route.ts',mocks,{Date:Clock});return{calls,exports,post:(body,headers={},query='')=>exports.POST(request('/api/internal/fundamentals/primary'+query,body,headers))};
}
test('primary POST repeats owner checks and refuses cross origin, oversized/unbounded body, queries and arbitrary packet inputs before mutation',async()=>{
 const f=postFixture();assert.equal(f.exports.GET,undefined);assert.equal(f.exports.maxDuration,60);assert.equal(classifyRequest('/api/internal/fundamentals/primary','POST').write,true);
 for(const[body,headers,query,status]of[
  ['action=run',{Origin:'https://other.test'},'',403],['action=run',{},'?reset=1',400],['action=run',{'Content-Type':'application/json'},'',400],['x'.repeat(257),{},'',400],['action=run',{'content-length':'257'},'',400],['action=reset',{},'',400],['action=accept&packet={}&reviewer=R2',{},'',400],['action=run&url=https://other.test',{},'',400],
 ]){const r=await f.post(body,headers,query);assert.equal(r.status,status);assert.equal(r.headers.get('cache-control'),'no-store');}
 assert.equal(f.calls.read,0);assert.equal(f.calls.run,0);assert.equal(f.calls.rpc.length,0);assert.equal(f.calls.owner,8);
 const denied=postFixture({denied:true});await assert.rejects(()=>denied.post('action=run'),/Owner/);assert.equal(denied.calls.read,0);
});
test('explicit controls cannot resume global collection; one run calls at most one bounded step and accept supplies only exact registered digest/revisions',async()=>{
 const f=postFixture();for(const action of['start','resume','stop'])assert.equal((await f.post('action='+action)).status,200);
 assert.deepEqual(f.calls.rpc.map(x=>x.name),['primary_set_operation','primary_set_operation','primary_set_operation']);assert.deepEqual(f.calls.rpc.map(x=>x.args.p_enabled),[true,true,false]);assert.equal(f.calls.run,0);
 assert.equal((await f.post('action=run')).status,200);assert.equal(f.calls.run,1);
 const digest='a'.repeat(64);assert.equal((await f.post(`action=accept&digest=${digest}&revision=3&sourceRevision=4`)).status,200);
 const accepted=f.calls.rpc.at(-1);assert.equal(accepted.name,'primary_accept');assert.deepEqual(JSON.parse(JSON.stringify(accepted.args)),{p_owner:'synthetic-owner',p_digest:digest,p_operation_revision:3,p_source_revision:4});
 for(const progress of[{collectionEnabled:false},{enabled:false},{activated:false}]){const g=postFixture({progress});assert.equal((await g.post('action=run')).status,409);assert.equal(g.calls.run,0);assert.equal((await g.post('action=stop')).status,200);}
 const done=postFixture({progress:{pending:0}});assert.equal((await done.post('action=run')).status,200);assert.equal(done.calls.run,0);
 const failed=postFixture({runError:true});assert.equal((await failed.post('action=run')).status,503);assert.equal(failed.calls.run,1);
 const readFailure=postFixture({progressError:true});assert.equal((await readFailure.post('action=stop')).status,503);assert.equal(readFailure.calls.rpc.length,1);assert.equal(readFailure.calls.rpc[0].name,'primary_set_operation');assert.equal(readFailure.calls.rpc[0].args.p_enabled,false);assert.equal(readFailure.calls.run,0);
});
function downloadFixture(options={}){
 const bytes=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(1048576,65)]),pieces=[bytes.subarray(0,1048576),bytes.subarray(1048576)];
 const calls={owner:0,receipt:0,chunks:[]};
 const db={from(table){let sequence;return{select(){return this;},eq(name,value){if(name==='sequence')sequence=value;return this;},async single(){
  if(table==='primary_source_receipts'){calls.receipt++;return{data:{body_sha256:options.badReceipt?'b'.repeat(64):hash(bytes),bytes:options.tooLarge?41943041:bytes.length,media_type:'application/pdf',http_status:200},error:null};}
  assert.equal(table,'primary_capture_chunks');calls.chunks.push(sequence);const p=pieces[sequence-1];return{data:options.missing?null:{body_base64:p.toString('base64'),bytes:p.length,sha256:options.badChunk?'c'.repeat(64):hash(p)},error:null};
 }}}};
 const exports=load('../app/api/internal/fundamentals/primary/document/route.ts',{'node:crypto':{createHash},'next/server':{NextResponse},'@/lib/auth/session':{requireOwner:async()=>{calls.owner++;if(options.denied)throw Error('Owner required');}},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/fundamentals/manifest.mjs':{primaryTarget:value=>value==='C-G1'?{id:'C-G1'}:null}});
 return{calls,bytes,exports,get:(query='?target=C-G1')=>exports.GET(request('/api/internal/fundamentals/primary/document'+query))};
}
test('cached document GET privately verifies complete bytes before a bounded streamed download, without source/runtime work',async()=>{
 const f=downloadFixture();assert.equal(f.exports.POST,undefined);const response=await f.get();assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'private, no-store');assert.equal(response.headers.get('x-content-type-options'),'nosniff');assert.match(response.headers.get('content-disposition'),/^attachment; filename="C-G1-[a-f0-9]{64}\.pdf"$/);assert.equal(response.headers.get('content-type'),'application/pdf');
 assert.deepEqual(Buffer.from(await response.arrayBuffer()),f.bytes);assert.deepEqual(f.calls.chunks,[1,2,1,2]);assert.equal(f.calls.owner,1);
});
test('cached GET rejects members/extra targets and broken receipt/chunk integrity before successful download',async()=>{
 const denied=downloadFixture({denied:true});await assert.rejects(()=>denied.get(),/Owner/);assert.equal(denied.calls.receipt,0);
 for(const query of['','?target=C-G2','?target=C-G1&target=C-G1','?target=C-G1&url=other']){const f=downloadFixture();assert.equal((await f.get(query)).status,400);assert.equal(f.calls.receipt,0);}
 for(const options of[{badReceipt:true},{badChunk:true},{missing:true},{tooLarge:true}]){const f=downloadFixture(options),r=await f.get();assert.equal(r.status,503);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.doesNotMatch(await r.text(),/%PDF|[a-f0-9]{64}/);}
});

test('original POST deadline includes owner and progress time, and slow preflight never claims source work',async()=>{
 const slow=postFixture({authDelay:55000});assert.equal((await slow.post('action=run')).status,503);assert.equal(slow.calls.read,0);assert.equal(slow.calls.run,0);
 const read=postFixture({progressDelay:55000});assert.equal((await read.post('action=run')).status,503);assert.equal(read.calls.run,0);
 const within=postFixture({authDelay:10000,progressDelay:10000});assert.equal((await within.post('action=run')).status,200);assert.deepEqual(within.calls.deadlines,[155000]);
 const stop=postFixture({authDelay:60000});await stop.post('action=stop');assert.equal(stop.calls.rpc[0].args.p_enabled,false);
});
