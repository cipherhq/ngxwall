import 'server-only';
import {MAX_OUTPUT_TOKENS,MAX_REPORT_OUTPUT_TOKENS} from './policy.mjs';
export type ModelRequest={model:string;key:string;system:string;user:string;requestId:string;maxOutputTokens?:number;outputSchema?:Record<string,unknown>};
export type ModelResult={text:string|null;input:number;output:number;cached:number;requestId:string;rejection?:'provider_refusal'|'provider_limit'|'provider_shape'};
export interface TagProvider { tag(request:ModelRequest):Promise<ModelResult> }
function outputBound(r:ModelRequest){const n=r.maxOutputTokens??MAX_OUTPUT_TOKENS;if(n!==MAX_OUTPUT_TOKENS&&n!==MAX_REPORT_OUTPUT_TOKENS)throw Error('Unsupported output bound');return n;}
type Json=Record<string,unknown>;
function object(x:unknown):Json {if(!x||typeof x!=='object'||Array.isArray(x))throw Error('Invalid provider response');return x as Json;}
function count(x:unknown):number {if(!Number.isSafeInteger(x)||Number(x)<0)throw Error('Missing provider usage');return Number(x);}
async function response(url:string,headers:Record<string,string>,body:unknown):Promise<Json>{
 const result=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(30000),redirect:'error',cache:'no-store'});
 if(!result.ok)throw Error('Provider request failed');
 // Bound even successful responses; never log or persist raw model/provider text.
 const reader=result.body?.getReader();if(!reader)throw Error('Missing provider body');
 const chunks:Uint8Array[]=[];let size=0;
 try {for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw Error('Provider response too large');chunks.push(value);}}finally{await reader.cancel();}
 const bytes=new Uint8Array(size);let at=0;for(const c of chunks){bytes.set(c,at);at+=c.length;}
 return object(JSON.parse(new TextDecoder().decode(bytes)));
}
export const openaiProvider:TagProvider={async tag(r){
 const d=await response('https://api.openai.com/v1/chat/completions',{'authorization':`Bearer ${r.key}`,'X-Client-Request-Id':r.requestId},{model:r.model,messages:[{role:'system',content:r.system},{role:'user',content:r.user}],response_format:r.outputSchema?{type:'json_schema',json_schema:{name:'ngxwall_forecast',strict:true,schema:r.outputSchema}}:{type:'json_object'},max_completion_tokens:outputBound(r),temperature:0,store:false,service_tier:'default'});
 const u=object(d.usage);
 if(d.model!==r.model||typeof d.id!=='string'||d.id.length<1||d.id.length>200)throw Error('Unknown provider billing identity');
 const usage={input:count(u.prompt_tokens),output:count(u.completion_tokens),cached:count(object(u.prompt_tokens_details).cached_tokens)};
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
 const d=await response('https://api.anthropic.com/v1/messages',{'x-api-key':r.key,'anthropic-version':'2023-06-01'},{model:r.model,system:r.system,messages:[{role:'user',content:r.user}],max_tokens:outputBound(r),...controls,service_tier:'standard_only'});
 const u=object(d.usage);
 // Writes and server tools were not requested and cannot be assumed free.
 if(d.model!==r.model||typeof d.id!=='string'||d.id.length<1||d.id.length>200||u.server_tool_use||count(u.cache_creation_input_tokens??0)!==0)throw Error('Unknown provider billing identity or usage');
 const cached=count(u.cache_read_input_tokens??0),uncached=count(u.input_tokens);
 const input=uncached+cached;if(!Number.isSafeInteger(input))throw Error('Missing provider usage');
 const usage={input,output:count(u.output_tokens),cached};
 const content=Array.isArray(d.content)?d.content:[];
 // Never retain reasoning or signatures. Ambiguous/unknown blocks are invalid
 // analysis while already measured billing still settles normally.
 const blocks=content.filter(b=>b&&typeof b==='object'&&(b as Json).type==='text') as Json[];
 const safe=content.every(b=>b&&typeof b==='object'&&['text','thinking','redacted_thinking'].includes(String((b as Json).type)));
 const text=d.stop_reason==='end_turn'&&safe&&blocks.length===1&&typeof blocks[0].text==='string'?blocks[0].text:null;
 return {text,...usage,requestId:d.id,...(text===null?{rejection:d.stop_reason==='refusal'?'provider_refusal' as const:d.stop_reason==='max_tokens'?'provider_limit' as const:'provider_shape' as const}:{})};
}};
