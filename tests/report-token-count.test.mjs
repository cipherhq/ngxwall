import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function load(fetch){
 const src=readFileSync(new URL('../lib/llm/providers.ts',import.meta.url),'utf8');
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 runInNewContext(`(function(exports,require){${js}\n})`,{fetch,AbortSignal,TextEncoder,TextDecoder,Uint8Array,Date})(exports,n=>n==='server-only'?{}:{MAX_OUTPUT_TOKENS:1600,MAX_REPORT_OUTPUT_TOKENS:6000});
 return exports;
}
function fakeResponse(n){return {ok:true,body:{getReader(){let sent=false;return {async read(){if(sent)return {done:true};sent=true;return {done:false,value:new TextEncoder().encode(JSON.stringify({input_tokens:n}))}},async cancel(){}}}}};}
const request={model:'claude-sonnet-5-5',key:'secret',system:'system',user:'evidence',requestId:'fixture',maxOutputTokens:6000,outputSchema:{type:'object'}};
test('counts full schema before forecast admission and rejects excessive estimates',async()=>{
 const calls=[];const m=load(async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return fakeResponse(1234)});
 assert.equal(await m.countReportInput('anthropic',request),1234);
 assert.match(calls[0].url,/messages\/count_tokens$/);assert.deepEqual(calls[0].body.output_config.format.schema,request.outputSchema);
 const blocked=load(async()=>fakeResponse(80001));await assert.rejects(blocked.countReportInput('anthropic',request),/response_limit/);
});
test('OpenAI count uses the corresponding structured request',async()=>{
 let call;const m=load(async(url,opts)=>{call={url,body:JSON.parse(opts.body)};return fakeResponse(321)});
 assert.equal(await m.countReportInput('openai',{...request,model:'gpt-4.1-mini-2025-04-14'}),321);
 assert.match(call.url,/responses\/input_tokens$/);assert.equal(call.body.text.format.name,'ngxwall_forecast');assert.equal(call.body.instructions,'system');
});
