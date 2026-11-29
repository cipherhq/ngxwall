import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';
function load(fetch){const src=readFileSync(new URL('../lib/llm/providers.ts',import.meta.url),'utf8');const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{fetch,AbortSignal,TextDecoder,Uint8Array})(exports,n=>n==='server-only'?{}:{MAX_OUTPUT_TOKENS:1600});return exports;}
const r={model:'snapshot',key:'mock-key',system:'Only quoted data',user:'headline',requestId:'client-id'};
test('OpenAI adapter is bounded no-tools and requires complete measured usage',async()=>{
 let request;const m=load(async(url,options)=>{request={url,...options};return Response.json({id:'response-id',model:'snapshot',choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{prompt_tokens:100,completion_tokens:50,prompt_tokens_details:{cached_tokens:0}}});});
 const result=await m.openaiProvider.tag(r);assert.equal(result.input,100);const body=JSON.parse(request.body);assert.equal(body.tools,undefined);assert.equal(body.max_completion_tokens,1600);assert.equal(body.store,false);assert.equal(request.redirect,'error');assert.equal(result.requestId,'response-id');assert.equal(request.headers['X-Client-Request-Id'],'client-id');
 for(const data of [{choices:[]},{choices:[{finish_reason:'length',message:{content:'{}'}}],usage:{}},{choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{prompt_tokens:3,completion_tokens:1}}]){const x=load(async()=>Response.json(data));await assert.rejects(x.openaiProvider.tag(r));}
});
test('Anthropic adapter sends no tools or caching and rejects unexpected billable categories',async()=>{
 let request;const data={id:'anthropic-id',model:'snapshot',stop_reason:'end_turn',content:[{type:'text',text:'{}'}],usage:{input_tokens:100,output_tokens:50}};
 const m=load(async(url,options)=>{request={url,...options};return Response.json(data)});assert.equal((await m.anthropicProvider.tag(r)).output,50);const body=JSON.parse(request.body);assert.equal(body.tools,undefined);assert.equal(body.max_tokens,1600);assert.equal(body.thinking,undefined);
 const x=load(async()=>Response.json({...data,usage:{...data.usage,cache_creation_input_tokens:5}}));await assert.rejects(x.anthropicProvider.tag(r));
});
test('network, HTTP and oversized failures remain sanitized and cannot be retried by adapter',async()=>{
 let calls=0;const m=load(async()=>{calls++;return new Response('secret error',{status:500})});await assert.rejects(m.openaiProvider.tag(r),/Provider request failed/);assert.equal(calls,1);
 const huge=load(async()=>new Response('x'.repeat(70000)));await assert.rejects(huge.openaiProvider.tag(r),error=>error.reason==='response_limit');
});

test('OpenAI output token limit keeps measured billing separate from invalid content',async()=>{
 const data={id:'response-limit',model:'snapshot',choices:[{finish_reason:'length',message:{content:'{"article_id":"possibly-valid-but-truncated"}'}}],usage:{prompt_tokens:140,completion_tokens:1600,prompt_tokens_details:{cached_tokens:0}}};
 const m=load(async()=>Response.json(data));const result=await m.openaiProvider.tag(r);
 assert.equal(result.text,null);assert.equal(result.input,140);assert.equal(result.output,1600);assert.equal(result.requestId,'response-limit');
 const unknown=load(async()=>Response.json({...data,usage:{prompt_tokens:140}}));await assert.rejects(unknown.openaiProvider.tag(r),/usage/);
});
test('Anthropic max_tokens keeps measured billing separate from invalid content',async()=>{
 const data={id:'anthropic-limit',model:'snapshot',stop_reason:'max_tokens',content:[{type:'text',text:'{"article_id":"possibly-valid-but-truncated"}'}],usage:{input_tokens:140,output_tokens:1600}};
 const m=load(async()=>Response.json(data));const result=await m.anthropicProvider.tag(r);
 assert.equal(result.text,null);assert.equal(result.input,140);assert.equal(result.output,1600);assert.equal(result.cached,0);assert.equal(result.requestId,'anthropic-limit');
 const unknown=load(async()=>Response.json({...data,usage:{input_tokens:140}}));await assert.rejects(unknown.anthropicProvider.tag(r),/usage/);
});

test('Claude 5.5 omits sampling controls, uses low effort and selects text without retaining thinking',async()=>{
 let body;const req={...r,model:'claude-haiku-5-5'};
 const data={id:'haiku55-id',model:req.model,stop_reason:'end_turn',content:[{type:'thinking',thinking:'private reasoning',signature:'private signature'},{type:'text',text:'{}'}],usage:{input_tokens:100,output_tokens:500,cache_read_input_tokens:100000}};
 const m=load(async(_url,options)=>{body=JSON.parse(options.body);return Response.json(data)});
 const result=await m.anthropicProvider.tag(req);assert.equal(result.text,'{}');assert.equal(result.input,100100);assert.equal(result.cached,100000);assert.equal(result.output,500);
 assert.equal(body.temperature,undefined);assert.equal(body.top_p,undefined);assert.equal(body.top_k,undefined);assert.equal(body.thinking.type,'adaptive');assert.equal(body.output_config.effort,'low');assert.equal(body.tools,undefined);assert.equal(body.cache_control,undefined);
 assert.doesNotMatch(JSON.stringify(result),/private reasoning|private signature/);
 for(const content of [[{type:'thinking',signature:'private'}],[{type:'text',text:'{}'},{type:'text',text:'{}'}],[{type:'tool_use',id:'tool'}]]){
  const x=load(async()=>Response.json({...data,content}));assert.equal((await x.anthropicProvider.tag(req)).text,null);
 }
 const truncated=load(async()=>Response.json({...data,stop_reason:'max_tokens',content:[{type:'redacted_thinking',data:'private'}]}));assert.equal((await truncated.anthropicProvider.tag(req)).text,null);
 for(const change of [{model:'unknown'},{id:undefined},{usage:{input_tokens:1}},{usage:{input_tokens:1,output_tokens:2,cache_creation_input_tokens:1}},{usage:{input_tokens:1,output_tokens:2,server_tool_use:{web_search_requests:1}}}]){const x=load(async()=>Response.json({...data,...change}));await assert.rejects(x.anthropicProvider.tag(req));}
});
