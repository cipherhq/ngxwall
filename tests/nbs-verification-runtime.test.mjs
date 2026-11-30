import test from'node:test';import assert from'node:assert/strict';import{readFileSync}from'node:fs';import{runInNewContext}from'node:vm';import ts from'typescript';import{fetchVerificationDocument,NBS_VERIFICATION_URLS}from'../lib/market-strip/nbs-verification-fetch.mjs';import{SourceError,robotsAllows,retrySeconds}from'../lib/market-strip/source-fetch.mjs';
import{readNbsZipDocuments as readActualNbsZipDocuments}from'../lib/market-strip/parsers.mjs';
const actor='85000000-0000-4000-8000-000000000001',token='85000000-0000-4000-8000-000000000002',release='https://microdata.nigerianstat.gov.ng/index.php/catalog/154/download/123';
function fixture(){
 const state={calls:[],documents:[],claimed:false,parseFailure:false,denyStore:false,status:200,transportFailure:null,streamChunks:0};let deadline;
 const db={async rpc(name,args){state.calls.push(name);if(name==='strip_claim_nbs_verification'){deadline=args.p_deadline;if(state.claimed)return{data:[],error:null};state.claimed=true;return{data:[{token,deadline_at:deadline}],error:null};}if(name==='strip_admit_nbs_verification')return{data:token,error:null};if(name==='strip_store_nbs_verification'){if(state.denyStore)return{data:false,error:null};state.documents.push(args);return{data:true,error:null};}assert.equal(name,'strip_finish_nbs_verification');state.finish=args;return{data:true,error:null};},from(){const q={select(){return q},eq(){return q},async maybeSingle(){return{data:{token,status:'running',deadline_at:new Date(Date.now()-1).toISOString()},error:null}}};return q;}};
 const deps={
  'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},
  './nbs-verification-fetch.mjs':{NBS_VERIFICATION_URLS,fetchVerificationDocument:(role,url,options)=>fetchVerificationDocument(role,url,{...options,fetcher:async(_url,request)=>{
   state.calls.push('HTTP:'+role);
   if(state.transportFailure==='network')throw new TypeError('private native network details');
   if(state.transportFailure==='abort')throw new DOMException('private native abort details','AbortError');
   if(state.transportFailure==='timeout')return new Promise((resolve,reject)=>{
    state.timeoutSignal=request.signal;
    const watchdog=setTimeout(()=>reject(Error('Synthetic timeout signal did not fire')),2000);
    request.signal.addEventListener('abort',()=>{clearTimeout(watchdog);reject(request.signal.reason);},{once:true});
   });
   const type=role==='robots'?'text/plain':role==='catalog'?'text/html':'application/octet-stream';
   if(state.transportFailure==='stream')return new Response(new ReadableStream({pull(controller){if(state.streamChunks++===0)controller.enqueue(new Uint8Array([1,2]));else controller.error(new TypeError('private native stream details'));}}),{headers:{'content-type':type}});
   const body=role==='robots'?'User-agent: *\nAllow: /\n':role==='catalog'?'synthetic catalog':'invalid synthetic archive';
   return new Response(body,{status:state.status,headers:{'content-type':type}});
  }})},
  './source-fetch.mjs':{SourceError,robotsAllows,retrySeconds},
  './parsers.mjs':{discoverNbsRelease:()=>({sourceUrl:release}),readNbsZipDocuments:body=>{assert.equal(state.documents.length,3,'All actual responses must be durable before archive parsing');if(state.parseFailure)return readActualNbsZipDocuments(body);return{pdf:new Uint8Array(),xlsx:new Uint8Array()};},parseNbsWorkbook:()=>[{series:'nbs_headline_yoy_base2024',value:'14.06'}]},
  '@/lib/market/official-document':{extractOfficialPages:async()=>[],officialSummaryText:()=>''},'@/lib/market/validation.mjs':{watDate:()=> '2026-11-30'}
 };
 const code=ts.transpileModule(readFileSync(new URL('../lib/market-strip/nbs-verification.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${code}\n})`,{Buffer,Date,Number,TextDecoder,console:{error(){}}})(exports,n=>{assert.ok(n in deps,'Unexpected dependency '+n);return deps[n]});
 return{state,run:(deadlineMs=55000)=>exports.verifyNbsOnce(actor,Date.now()+deadlineMs),finalize:()=>exports.finalizeExpiredNbsVerification(actor)};
}
test('successful owner pipeline durably stores three bounded responses then finalizes without auto-enable',async()=>{const f=fixture();assert.equal(await f.run(),'success');assert.equal(f.state.documents.length,3);assert.equal(f.state.finish.p_error,null);assert.equal(f.state.calls.filter(x=>x.startsWith('HTTP:')).length,3);assert.equal(await f.run(),'unavailable');assert.equal(f.state.calls.filter(x=>x.startsWith('HTTP:')).length,3);assert.equal(f.state.calls.includes('strip_set_source'),false);});
test('actual archive parser failure retains all three saved responses and cannot request again',async()=>{const f=fixture();f.state.parseFailure=true;assert.equal(await f.run(),'failed');assert.equal(f.state.documents.length,3);assert.equal(f.state.finish.p_error,'invalid_document');assert.equal(f.state.finish.p_records,null);assert.equal(await f.run(),'unavailable');assert.equal(f.state.calls.filter(x=>x.startsWith('HTTP:')).length,3);});
for(const failure of['network','abort','timeout','stream'])test('real runner/transport classifies native '+failure+' as fetch_failed with one attempt and no completed document',async()=>{
 const f=fixture();f.state.transportFailure=failure;
 assert.equal(await f.run(failure==='timeout'?700:55000),'failed');
 assert.equal(f.state.finish.p_error,'fetch_failed');assert.equal(f.state.finish.p_records,null);
 assert.equal(f.state.documents.length,0);assert.equal(f.state.calls.filter(x=>x.startsWith('HTTP:')).length,1);
 assert.doesNotMatch(JSON.stringify(f.state.finish),/private native|Synthetic timeout/);
 if(failure==='timeout')assert.equal(f.state.timeoutSignal.aborted,true);
 if(failure==='stream')assert.ok(f.state.streamChunks>=2,'A partial stream must fail before complete-body storage');
 assert.equal(await f.run(),'unavailable');assert.equal(f.state.calls.filter(x=>x.startsWith('HTTP:')).length,1);
});
test('completed forbidden response is saved before terminal rejection, and failed persistence prevents later stages',async()=>{const f=fixture();f.state.status=403;assert.equal(await f.run(),'failed');assert.equal(f.state.documents.length,1);assert.equal(f.state.documents[0].p_status,403);assert.equal(f.state.finish.p_error,'source_denied');const stopped=fixture();stopped.state.denyStore=true;assert.equal(await stopped.run(),'failed');assert.equal(stopped.state.documents.length,0);assert.equal(stopped.state.calls.filter(x=>x.startsWith('HTTP:')).length,1);});
test('explicit expired finalization records failure without claiming or fetching',async()=>{const f=fixture();assert.equal(await f.finalize(),true);assert.deepEqual(f.state.calls,['strip_finish_nbs_verification']);});
test('owner page GET has no verification claim/fetch/write; original deadline starts before owner authentication',()=>{const page=readFileSync(new URL('../app/(protected)/market-setup/page.tsx',import.meta.url),'utf8');assert.doesNotMatch(page,/verifyNbsOnce\(|strip_claim_nbs_verification|strip_store_nbs_verification|\.insert\(|\.update\(/);const actions=readFileSync(new URL('../app/(protected)/market-setup/actions.ts',import.meta.url),'utf8');assert.match(actions,/const deadline=Date\.now\(\)\+55000,user=await requireOwner\(\)/);});
