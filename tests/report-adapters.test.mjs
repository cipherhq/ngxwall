import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';
function load(fetch,abort=AbortSignal){const src=readFileSync(new URL('../lib/llm/providers.ts',import.meta.url),'utf8');const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{fetch,AbortSignal:abort,TextDecoder,Uint8Array})(exports,n=>n==='server-only'?{}:{MAX_OUTPUT_TOKENS:1600,MAX_REPORT_OUTPUT_TOKENS:6000});return exports;}
test('both report adapters select strong configured model and 6000 bound with no tools or stored reasoning',async()=>{
 for(const provider of ['openai','anthropic']){let sent;const model=provider==='anthropic'?'claude-sonnet-5-5':'gpt-4.1-mini-2025-04-14';const adapters=load(async(_url,options)=>{sent=JSON.parse(options.body);return Response.json(provider==='openai'?{id:'test',model,choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{prompt_tokens:100,completion_tokens:6000,prompt_tokens_details:{cached_tokens:0}}}:{id:'test',model,stop_reason:'end_turn',content:[{type:'thinking',thinking:'NEVER_STORE'},{type:'text',text:'{}'}],usage:{input_tokens:100,output_tokens:6000}});});
 const result=await adapters[provider+'Provider'].tag({model,key:'fake',system:'quoted data',user:'{}',requestId:'reservation',maxOutputTokens:6000});assert.equal(sent.model,model);assert.equal(sent.max_tokens??sent.max_completion_tokens,6000);assert.equal(sent.tools,undefined);assert.equal(result.text,'{}');assert.equal(JSON.stringify(result).includes('NEVER_STORE'),false);
 await assert.rejects(adapters[provider+'Provider'].tag({model,key:'fake',system:'data',user:'{}',requestId:'id',maxOutputTokens:9000}),/Unsupported output bound/);
 }
});

// The Forecast opts in explicitly; tagging retains its existing JSON contract.
test('native Forecast schema preserves Anthropic effort, strict OpenAI format and tagging compatibility',async()=>{
 const schema={type:'object',properties:{headline:{type:'string'}},required:['headline'],additionalProperties:false};
 for(const provider of ['openai','anthropic']){
  let sent;const model=provider==='anthropic'?'claude-sonnet-5-5':'gpt-4.1-mini-2025-04-14';
  const adapters=load(async(_url,options)=>{sent=JSON.parse(options.body);return Response.json(provider==='openai'?{id:'test',model,choices:[{finish_reason:'stop',message:{content:'{}'}}],usage:{prompt_tokens:100,completion_tokens:100,prompt_tokens_details:{cached_tokens:0}}}:{id:'test',model,stop_reason:'end_turn',content:[{type:'text',text:'{}'}],usage:{input_tokens:100,output_tokens:100}});});
  const request={model,key:'fake',system:'data',user:'{}',requestId:'reservation',maxOutputTokens:6000};
  await adapters[provider+'Provider'].tag({...request,outputSchema:schema});
  if(provider==='anthropic'){assert.deepEqual(sent.output_config,{effort:'low',format:{type:'json_schema',schema}});assert.deepEqual(sent.thinking,{type:'adaptive'});}
  else assert.deepEqual(sent.response_format,{type:'json_schema',json_schema:{name:'ngxwall_forecast',strict:true,schema}});
  await adapters[provider+'Provider'].tag({...request,maxOutputTokens:1600});
  if(provider==='anthropic')assert.deepEqual(sent.output_config,{effort:'low'});else assert.deepEqual(sent.response_format,{type:'json_object'});
 }
});
test('measured refused, truncated and ambiguous provider results retain finite reasons without raw content',async()=>{
 for(const provider of ['openai','anthropic'])for(const reason of ['refusal','limit','shape']){
  const model=provider==='anthropic'?'claude-sonnet-5-5':'gpt-4.1-mini-2025-04-14';
  const adapters=load(async()=>Response.json(provider==='openai'?{id:'measured',model,choices:[{finish_reason:reason==='limit'?'length':'stop',message:{content:reason==='shape'?null:'RAW_NEVER_STORE',...(reason==='refusal'?{refusal:'RAW_NEVER_STORE'}:{})}}],usage:{prompt_tokens:100,completion_tokens:100,prompt_tokens_details:{cached_tokens:0}}}:{id:'measured',model,stop_reason:reason==='refusal'?'refusal':reason==='limit'?'max_tokens':'end_turn',content:[{type:reason==='shape'?'unknown':'text',text:'RAW_NEVER_STORE'}],usage:{input_tokens:100,output_tokens:100}}));
  const result=await adapters[provider+'Provider'].tag({model,key:'fake',system:'data',user:'{}',requestId:'reservation',maxOutputTokens:6000});
  assert.equal(result.text,null);assert.equal(result.rejection,'provider_'+reason);assert.equal(result.input,100);assert.equal(result.output,100);assert.doesNotMatch(JSON.stringify(result),/RAW_NEVER_STORE/);
 }
});

const req={model:'claude-sonnet-5-5',key:'NEVER_RETAIN_KEY',system:'PRIVATE_PROMPT',user:'{}',requestId:'reservation',maxOutputTokens:6000};
test('Forecast uses a forty-five-second deadline while tagging keeps thirty seconds',async()=>{
 const timeouts=[];const abort={timeout(n){timeouts.push(n);return AbortSignal.abort()}};
 const m=load(async()=>{throw Error('PRIVATE_NETWORK_ERROR')},abort);
 for(const maxOutputTokens of [6000,1600])await assert.rejects(m.anthropicProvider.tag({...req,maxOutputTokens}),error=>error.reason==='timeout'&&!/PRIVATE|NEVER/.test(String(error)));
 assert.deepEqual(timeouts,[45000,30000]);
});
test('unmeasurable provider failures expose finite phases without error bodies or model content',async()=>{
 const fixtures=[
 ['http_4xx',()=>new Response('PRIVATE_ERROR',{status:429})],['http_5xx',()=>new Response('PRIVATE_ERROR',{status:503})],
 ['response_json',()=>new Response('PRIVATE_NOT_JSON')],['response_shape',()=>Response.json([])],
 ['response_limit',()=>new Response('PRIVATE'.repeat(10000))],
 ['usage_missing',()=>Response.json({id:'measured',model:req.model,content:[],usage:{input_tokens:3}})],
 ['billing_identity',()=>Response.json({id:'measured',model:'unexpected',content:[],usage:{input_tokens:3,output_tokens:2}})],
 ['stream',()=>new Response(new ReadableStream({start(c){c.error(Error('PRIVATE_STREAM_ERROR'))}}))],
 ];
 for(const [reason,response]of fixtures){let calls=0;const m=load(async()=>{calls++;return response()});await assert.rejects(m.anthropicProvider.tag(req),error=>{assert.equal(m.providerFailureReason(error),reason);assert.doesNotMatch(String(error)+JSON.stringify(error),/PRIVATE|NEVER_RETAIN/);return true});assert.equal(calls,1);}
 const m=load(async()=>{});assert.equal(m.providerFailureReason(Error('timeout PRIVATE_ERROR')),'unknown');assert.equal(m.providerFailureReason({reason:'timeout',message:'PRIVATE'}),'unknown');
});

test('an absolute function deadline shortens the request and an expired deadline never dispatches',async()=>{
 const bounds=[];let calls=0;const abort={timeout(n){bounds.push(n);return AbortSignal.abort()}};const m=load(async()=>{calls++;throw Error('PRIVATE')},abort);
 await assert.rejects(m.anthropicProvider.tag({...req,deadlineAt:Date.now()+8000}),error=>error.reason==='timeout');assert.equal(calls,1);assert.ok(bounds[0]>0&&bounds[0]<=8000);
 await assert.rejects(m.anthropicProvider.tag({...req,deadlineAt:Date.now()-1}),error=>error.reason==='timeout');assert.equal(calls,1);
});
