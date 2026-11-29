import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';
function load(fetch){const src=readFileSync(new URL('../lib/llm/providers.ts',import.meta.url),'utf8');const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{fetch,AbortSignal,TextDecoder,Uint8Array})(exports,n=>n==='server-only'?{}:{MAX_OUTPUT_TOKENS:1600,MAX_REPORT_OUTPUT_TOKENS:6000});return exports;}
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
