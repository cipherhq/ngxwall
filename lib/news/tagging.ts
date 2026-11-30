import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {config,costMicro,makePrompt,validateTag,MAX_OUTPUT_TOKENS,PRICING_VERSION,TAGGING_POLICY_VERSION,TAG_SECTORS,type PromptArticle,type Tag} from '@/lib/llm/policy.mjs';
import {openaiProvider,anthropicProvider,providerFailureReason} from '@/lib/llm/providers';
import {freezeCurrentReference,type CurrentTagReference} from '@/lib/llm/current-reference.mjs';
import {recordTagReferenceReadiness,type TagReferenceReason} from '@/lib/alerts';
export type TagRun={status:'paused'|'idle'|'tagged'|'invalid'|'uncertain'|'unverified_max'|'unavailable';count:number};
/** Background entry only. Reader queries never invoke tagging. At most one paid call. */
export async function runPendingNewsTags():Promise<TagRun>{
 const setup=config(process.env);if(!setup)return {status:'paused',count:0};
 const db=adminClient();
 let reservation:string|null=null,trustedUsage=false;
 let referenceFailure:TagReferenceReason|null=null;let reference:CurrentTagReference|null=null;
 try{
  const safety=await db.rpc('llm_expire_uncertain');
  if(safety.error)throw Error('Budget safety unavailable');
  if(safety.data!==false)return {status:'paused',count:0};
  const [articleRows,referenceRows]=await Promise.all([
   db.rpc('news_quality_pending_article'),
   db.rpc('news_tag_current_reference'),
  ]);
  if(articleRows.error)throw Error('Tagging data unavailable');
  const article=(articleRows.data as PromptArticle[]|null)?.[0];
  if(!article)return {status:'idle',count:0};
  try{if(referenceRows.error)throw Error('reference_unavailable');reference=freezeCurrentReference(referenceRows.data);}catch(error){const code=(error as {code?:string}).code;referenceFailure=['reference_incomplete','reference_ambiguous'].includes(code??'')?code as TagReferenceReason:'reference_unavailable';throw Error('Reference preflight failed');}
  const symbols=new Set<string>(reference.instruments.map(r=>r.symbol)),sectors=new Set<string>(TAG_SECTORS);
  let prompt;
  try{prompt=makePrompt(article,reference.instruments,{as_of:reference.as_of,body_sha256:reference.body_sha256,fingerprint:reference.fingerprint});}catch(error){if((error as {message?:string})?.message==='LLM input exceeds bound')referenceFailure='reference_oversized';else console.error('News tagging pre-admission failed: prompt_invalid');throw Error('Prompt preflight failed');}
  if(!await recordTagReferenceReadiness(null,reference)){referenceFailure='reference_unavailable';throw Error('Reference preflight changed');}
  const provider=setup.provider==='openai'?openaiProvider:anthropicProvider;
  // Construct everything before the reservation/admission await.
  const request={model:setup.model,key:setup.key,...prompt,requestId:crypto.randomUUID()};
  const maximum=costMicro(setup.price,setup.price.maxInput,MAX_OUTPUT_TOKENS);
  const grant=await db.rpc('llm_reserve_quality',{p_article:article.id,p_provider:setup.provider,p_model:setup.model,p_version:PRICING_VERSION,p_policy_version:TAGGING_POLICY_VERSION,p_context_id:article.context_id??null,p_reference:reference});
  if(grant.error){if(grant.error.code==='PXR01')referenceFailure='reference_changed';throw Error('Budget reservation unavailable');}
  if(typeof grant.data!=='string')return {status:'paused',count:0};
  reservation=grant.data;
  const result=await provider.tag(request);
  const actual=costMicro(setup.price,result.input,result.output,result.cached);
  if(actual>maximum)throw Error('Usage exceeds reserved maximum');
  trustedUsage=true;
  let tag:Tag|null=null;
  if(result.text!==null)try{tag=validateTag(JSON.parse(result.text),article.id,symbols,sectors);}catch{/* Invalid model text is never persisted. Billing still settles. */}
  const settled=await db.rpc('llm_settle',{p_reservation:reservation,p_input:result.input,p_output:result.output,p_cached:result.cached,p_request:result.requestId,p_tag:tag});
  if(settled.error)throw Error('Usage settlement unavailable');
  return {status:settled.data===true?'tagged':'invalid',count:settled.data===true?1:0};
 }catch(error){
  if(!reservation&&referenceFailure){console.error('News tagging pre-admission failed: '+referenceFailure);await recordTagReferenceReadiness(referenceFailure);}
  if(reservation){if(!trustedUsage)try{const maximum=await db.rpc('llm_settle_unverified_max',{p_reservation:reservation,p_reason:providerFailureReason(error)});if(maximum.error)throw Error('Conservative charge unavailable');return {status:'unverified_max',count:0};}catch{/* Accounting unavailable: preserve the existing durable uncertainty fence. */}
   console.error('News tagging paused after an accounting failure');try{const r=await db.rpc('llm_mark_uncertain',{p_reservation:reservation});if(r.error)console.error('LLM uncertainty persistence failed');}catch{console.error('LLM uncertainty persistence failed');}return {status:'uncertain',count:0};}
  return {status:'unavailable',count:0};
 }
}
