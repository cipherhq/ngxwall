import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {config,costMicro,makePrompt,validateTag,MAX_OUTPUT_TOKENS,PRICING_VERSION,TAGGING_POLICY_VERSION,TAG_SECTORS,type PromptArticle,type Tag} from '@/lib/llm/policy.mjs';
import {openaiProvider,anthropicProvider,providerFailureReason} from '@/lib/llm/providers';
import {freezeCurrentReference,type CurrentTagReference} from '@/lib/llm/current-reference.mjs';
import {reconcileArticleTickers} from '@/lib/llm/ticker-match.mjs';
import {emitAlert,recordTagReferenceReadiness,type TagReferenceReason} from '@/lib/alerts';
export type TagRun={status:'paused'|'idle'|'tagged'|'invalid'|'uncertain'|'unverified_max'|'unavailable'|'deadline'|'selection_conflict';count:number;admitted:number;dispatched:number;measured:boolean};
/** Background entry only. Reader queries never invoke tagging. At most one paid call. */
export async function runPendingNewsTags(jobDeadlineAt=Date.now()+55_000,options:{now?:()=>number;seen?:Set<string>}={}):Promise<TagRun>{
 const now=options.now??Date.now,seen=options.seen??new Set<string>();let admitted=0,dispatched=0;
 const outcome=(status:TagRun['status'],count=0,measured=false):TagRun=>({status,count,admitted,dispatched,measured});
 if(!Number.isFinite(jobDeadlineAt)||jobDeadlineAt>now()+55_000||jobDeadlineAt-now()<38_000)return outcome('deadline');
 const setup=config(process.env);if(!setup)return outcome('paused');
 const db=adminClient();
 let reservation:string|null=null,trustedUsage=false;
 let referenceFailure:TagReferenceReason|null=null;let reference:CurrentTagReference|null=null;
 try{
  const safety=await db.rpc('llm_expire_uncertain');
  if(safety.error)throw Error('Budget safety unavailable');
  if(safety.data!==false)return outcome('paused');
  const [articleRows,referenceRows]=await Promise.all([
   db.rpc('news_quality_pending_article'),
   db.rpc('news_tag_current_reference'),
  ]);
  if(articleRows.error)throw Error('Tagging data unavailable');
  const article=(articleRows.data as PromptArticle[]|null)?.[0];
  if(!article)return outcome('idle');
  if(seen.has(article.id))return outcome('selection_conflict');
  seen.add(article.id);
  try{if(referenceRows.error)throw Error('reference_unavailable');reference=freezeCurrentReference(referenceRows.data);}catch(error){const code=(error as {code?:string}).code;referenceFailure=['reference_incomplete','reference_ambiguous'].includes(code??'')?code as TagReferenceReason:'reference_unavailable';throw Error('Reference preflight failed');}
  const symbols=new Set<string>(reference.instruments.map(r=>r.symbol)),sectors=new Set<string>(TAG_SECTORS);
  let prompt;
  try{prompt=makePrompt(article,reference.instruments,{as_of:reference.as_of,body_sha256:reference.body_sha256,fingerprint:reference.fingerprint});}catch(error){if((error as {message?:string})?.message==='LLM input exceeds bound')referenceFailure='reference_oversized';else console.error('News tagging pre-admission failed: prompt_invalid');throw Error('Prompt preflight failed');}
  if(!await recordTagReferenceReadiness(null,reference)){referenceFailure='reference_unavailable';throw Error('Reference preflight changed');}
  const provider=setup.provider==='openai'?openaiProvider:anthropicProvider;
  // Construct everything before the reservation/admission await.
  const request={model:setup.model,key:setup.key,...prompt,requestId:crypto.randomUUID(),deadlineAt:jobDeadlineAt-5_000};
  const maximum=costMicro(setup.price,setup.price.maxInput,MAX_OUTPUT_TOKENS);
  if(jobDeadlineAt-now()<38_000)return outcome('deadline');
  const grant=await db.rpc('llm_reserve_quality_deadline',{p_article:article.id,p_provider:setup.provider,p_model:setup.model,p_version:PRICING_VERSION,p_policy_version:TAGGING_POLICY_VERSION,p_context_id:article.context_id??null,p_reference:reference,p_deadline:new Date(jobDeadlineAt).toISOString()});
  if(grant.error){if(grant.error.code==='PXD01')return outcome('deadline');if(grant.error.code==='PXR01')referenceFailure='reference_changed';throw Error('Budget reservation unavailable');}
  if(typeof grant.data!=='string')return outcome('paused');
  reservation=grant.data;admitted=1;
  if(jobDeadlineAt-now()<35_000){console.error('News tagging stopped: pre_dispatch_deadline');throw Error('Tagging pre-dispatch deadline');}
  dispatched=1;const result=await provider.tag(request);
  let late=now()>=jobDeadlineAt-5_000;
  const actual=costMicro(setup.price,result.input,result.output,result.cached);
  if(actual>maximum)throw Error('Usage exceeds reserved maximum');
  trustedUsage=true;
  let tag:Tag|null=null, invalidReason:string|null=null;
  if(!late&&result.text!==null)try{tag=validateTag(JSON.parse(result.text),article.id,symbols,sectors);tag.tickers=reconcileArticleTickers(article,reference.instruments,tag.tickers);}catch(error){invalidReason=error instanceof SyntaxError?'invalid_json':'invalid_tag_schema';}
  late=late||now()>=jobDeadlineAt-5_000;
  if(late)tag=null;
  const settled=await db.rpc('llm_settle',{p_reservation:reservation,p_input:result.input,p_output:result.output,p_cached:result.cached,p_request:result.requestId,p_tag:tag});
  if(settled.error||typeof settled.data!=='boolean')throw Error('Usage settlement unavailable');
  if(invalidReason){const logged=await emitAlert({kind:'job_failed',detail:`News tagging validation failed: ${invalidReason}; article ${article.id}.`});if(!logged){console.error('Tagging failure diagnostic unavailable');return outcome('unavailable',0,true);}}
  return outcome(late?'deadline':settled.data===true?'tagged':'invalid',!late&&settled.data===true?1:0,true);
 }catch(error){
  if(!reservation&&referenceFailure){console.error('News tagging pre-admission failed: '+referenceFailure);await recordTagReferenceReadiness(referenceFailure);}
  if(reservation){if(!trustedUsage)try{const maximum=await db.rpc('llm_settle_unverified_max',{p_reservation:reservation,p_reason:error instanceof Error&&error.message==='Tagging pre-dispatch deadline'?'timeout':providerFailureReason(error)});if(maximum.error||maximum.data!==true)throw Error('Conservative charge unavailable');return outcome('unverified_max');}catch{/* Accounting unavailable: preserve the existing durable uncertainty fence. */}
   console.error('News tagging paused after an accounting failure');try{const r=await db.rpc('llm_mark_uncertain',{p_reservation:reservation});if(r.error)console.error('LLM uncertainty persistence failed');}catch{console.error('LLM uncertainty persistence failed');}return outcome('uncertain');}
  return outcome('unavailable');
 }
}

export type TagBatch={considered:number;admitted:number;dispatched:number;tagged:number;invalid:number;unverified:number;uncertain:number;stopReason:'limit'|'deadline'|'idle'|'paused'|'unavailable'|'unverified_max'|'uncertain'|'selection_conflict'};
/** One original handler deadline, sequential operations, no sixth selection. */
export async function runScheduledNewsTags(jobDeadlineAt:number,dependencies:{now?:()=>number;run?:typeof runPendingNewsTags}={}):Promise<TagBatch>{
 const now=dependencies.now??Date.now,run=dependencies.run??runPendingNewsTags,seen=new Set<string>();
 const result:TagBatch={considered:0,admitted:0,dispatched:0,tagged:0,invalid:0,unverified:0,uncertain:0,stopReason:'limit'};
 if(!Number.isFinite(jobDeadlineAt)||jobDeadlineAt>now()+55_000){result.stopReason='deadline';return result;}
 for(let i=0;i<5;i++){
  if(jobDeadlineAt-now()<38_000){result.stopReason='deadline';return result;}
  result.considered++;let item:TagRun;
  try{item=await run(jobDeadlineAt,{now,seen});}catch{result.stopReason='unavailable';return result;}
  result.admitted+=item.admitted;result.dispatched+=item.dispatched;
  if(item.status==='tagged'&&item.measured){result.tagged+=item.count;continue;}
  if(item.status==='invalid'&&item.measured){result.invalid++;continue;}
  if(item.status==='deadline'&&item.measured)result.invalid++;
  if(item.status==='unverified_max')result.unverified++;
  if(item.status==='uncertain')result.uncertain++;
  result.stopReason=item.status==='tagged'||item.status==='invalid'?'uncertain':item.status;return result;
 }
 return result;
}
