import 'server-only';
import {MAX_OUTPUT_TOKENS,MAX_REPORT_OUTPUT_TOKENS} from './policy.mjs';
export type ModelRequest={model:string;key:string;system:string;user:string;requestId:string;maxOutputTokens?:number;deadlineAt?:number;outputSchema?:Record<string,unknown>};
export type ModelResult={text:string|null;input:number;output:number;cached:number;requestId:string;rejection?:'provider_refusal'|'provider_limit'|'provider_shape'};
export interface TagProvider { tag(request:ModelRequest):Promise<ModelResult> }
function outputBound(r:ModelRequest){const n=r.maxOutputTokens??MAX_OUTPUT_TOKENS;if(n!==MAX_OUTPUT_TOKENS&&n!==MAX_REPORT_OUTPUT_TOKENS)throw Error('Unsupported output bound');return n;}
export type ProviderFailureReason='timeout'|'http_4xx'|'http_5xx'|'http_other'|'stream'|'response_shape'|'response_json'|'response_limit'|'usage_missing'|'billing_identity'|'unknown';
const failureReasons=new Set<ProviderFailureReason>(['timeout','http_4xx','http_5xx','http_other','stream','response_shape','response_json','response_limit','usage_missing','billing_identity','unknown']);
/** Only a finite phase is retained, never a provider body or thrown message. */
export class ProviderFailure extends Error {constructor(readonly reason:ProviderFailureReason){super('Provider request failed: '+reason);this.name='ProviderFailure';}}
export function providerFailureReason(error:unknown):ProviderFailureReason{return error instanceof ProviderFailure&&failureReasons.has(error.reason)?error.reason:'unknown';}
type Json=Record<string,unknown>;
function object(x:unknown,reason:ProviderFailureReason='response_shape'):Json {if(!x||typeof x!=='object'||Array.isArray(x))throw new ProviderFailure(reason);return x as Json;}
function count(x:unknown):number {if(!Number.isSafeInteger(x)||Number(x)<0)throw new ProviderFailure('usage_missing');return Number(x);}
async function response(url:string,headers:Record<string,string>,body:unknown,timeout:number):Promise<Json>{
 const signal=AbortSignal.timeout(timeout);let result:Response;
 try{result=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),signal,redirect:'error',cache:'no-store'});}catch{throw new ProviderFailure(signal.aborted?'timeout':'stream');}
 if(!result.ok){void result.body?.cancel().catch(()=>{});throw new ProviderFailure(result.status>=400&&result.status<500?'http_4xx':result.status>=500&&result.status<600?'http_5xx':'http_other');}
 const reader=result.body?.getReader();if(!reader)throw new ProviderFailure('response_shape');
 const chunks:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw new ProviderFailure('response_limit');chunks.push(value);}}
 catch(error){if(error instanceof ProviderFailure)throw error;throw new ProviderFailure(signal.aborted?'timeout':'stream');}
 finally{void reader.cancel().catch(()=>{});/* Cleanup cannot delay measured settlement beyond the request deadline. */}
 const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
 let parsed:unknown;try{parsed=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new ProviderFailure('response_json');}
 return object(parsed);
}
// Forecast has a nominal forty-five-second request budget. Its route supplies
// an earlier absolute deadline so slow preflight cannot consume settlement time.
function requestTimeout(r:ModelRequest){
 const maximum=outputBound(r)===MAX_REPORT_OUTPUT_TOKENS?45000:30000;
 if(r.deadlineAt===undefined)return maximum;
 const remaining=Math.floor(r.deadlineAt-Date.now());if(!Number.isFinite(remaining)||remaining<=0)throw new ProviderFailure('timeout');
 return Math.min(maximum,remaining);
}
// Count the full report request, including its output schema, before reserving
// or generating. A generous margin covers provider counting differences.
export async function countReportInput(provider:'openai'|'anthropic',r:ModelRequest):Promise<number>{
 const text=JSON.stringify({system:r.system,user:r.user,schema:r.outputSchema??null});
 if(new TextEncoder().encode(text).byteLength>50000)throw new ProviderFailure('response_limit');
 const format=r.outputSchema?{type:'json_schema',schema:r.outputSchema}:undefined;
 const result=provider==='anthropic'
  ?await response('https://api.anthropic.com/v1/messages/count_tokens',{'x-api-key':r.key,'anthropic-version':'2023-06-01'},{model:r.model,system:r.system,messages:[{role:'user',content:r.user}],...(format?{output_config:{format}}:{})},requestTimeout(r))
  :await response('https://api.openai.com/v1/responses/input_tokens',{'authorization':`Bearer ${r.key}`},{model:r.model,instructions:r.system,input:r.user,...(format?{text:{format:{...format,name:'ngxwall_forecast',strict:true}}}:{})},requestTimeout(r));
 const n=count(result.input_tokens);if(n>80000)throw new ProviderFailure('response_limit');return n;
}
export const openaiProvider:TagProvider={async tag(r){
 const d=await response('https://api.openai.com/v1/chat/completions',{'authorization':`Bearer ${r.key}`,'X-Client-Request-Id':r.requestId},{model:r.model,messages:[{role:'system',content:r.system},{role:'user',content:r.user}],response_format:r.outputSchema?{type:'json_schema',json_schema:{name:'ngxwall_forecast',strict:true,schema:r.outputSchema}}:{type:'json_object'},max_completion_tokens:outputBound(r),temperature:0,store:false,service_tier:'default'},requestTimeout(r));
 const u=object(d.usage,'usage_missing');
 if(d.model!==r.model||typeof d.id!=='string'||d.id.length<1||d.id.length>200)throw new ProviderFailure('billing_identity');
 const usage={input:count(u.prompt_tokens),output:count(u.completion_tokens),cached:count(object(u.prompt_tokens_details,'usage_missing').cached_tokens)};if(usage.cached>usage.input)throw new ProviderFailure('usage_missing');
 // Invalid/truncated content is an analysis failure, not unknown billing.
 // Return measured usage even when the model hit its requested output limit.
 const choices=Array.isArray(d.choices)?d.choices:[];
 const first=choices.length===1&&choices[0]&&typeof choices[0]==='object'?choices[0] as Json:null;
 const message=first?.message&&typeof first.message==='object'&&!Array.isArray(first.message)?first.message as Json:null;
 const text=first?.finish_reason==='stop'&&typeof message?.content==='string'&&!message.tool_calls&&!message.refusal?message.content:null;
 return {text,...usage,requestId:d.id,...(text===null?{rejection:message?.refusal?'provider_refusal' as const:first?.finish_reason==='length'?'provider_limit' as const:'provider_shape' as const}:{})};
}};
export const anthropicProvider:TagProvider={async tag(r){
 const modern=r.model==='claude-haiku-5-5'||r.model==='claude-sonnet-5-5';
 const controls={...(modern?{thinking:{type:'adaptive'}}:{temperature:0}),...((modern||r.outputSchema)?{output_config:{...(modern?{effort:'low'}:{}),...(r.outputSchema?{format:{type:'json_schema',schema:r.outputSchema}}:{})}}:{})};
 const d=await response('https://api.anthropic.com/v1/messages',{'x-api-key':r.key,'anthropic-version':'2023-06-01'},{model:r.model,system:r.system,messages:[{role:'user',content:r.user}],max_tokens:outputBound(r),...controls,service_tier:'standard_only'},requestTimeout(r));
 const u=object(d.usage,'usage_missing');
 // Writes and server tools were not requested and cannot be assumed free.
 if(d.model!==r.model||typeof d.id!=='string'||d.id.length<1||d.id.length>200||u.server_tool_use||count(u.cache_creation_input_tokens??0)!==0)throw new ProviderFailure('billing_identity');
 const cached=count(u.cache_read_input_tokens??0),uncached=count(u.input_tokens);
 const input=uncached+cached;if(!Number.isSafeInteger(input))throw new ProviderFailure('usage_missing');
 const usage={input,output:count(u.output_tokens),cached};
 const content=Array.isArray(d.content)?d.content:[];
 // Never retain reasoning or signatures. Ambiguous/unknown blocks are invalid
 // analysis while already measured billing still settles normally.
 const blocks=content.filter(b=>b&&typeof b==='object'&&(b as Json).type==='text') as Json[];
 const safe=content.every(b=>b&&typeof b==='object'&&['text','thinking','redacted_thinking'].includes(String((b as Json).type)));
 const text=d.stop_reason==='end_turn'&&safe&&blocks.length===1&&typeof blocks[0].text==='string'?blocks[0].text:null;
 return {text,...usage,requestId:d.id,...(text===null?{rejection:d.stop_reason==='refusal'?'provider_refusal' as const:d.stop_reason==='max_tokens'?'provider_limit' as const:'provider_shape' as const}:{})};
}};
