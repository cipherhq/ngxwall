import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {config,costMicro,makePrompt,validateTag,MAX_OUTPUT_TOKENS,PRICING_VERSION,TAGGING_POLICY_VERSION,TAG_SECTORS,type PromptArticle,type Tag} from '@/lib/llm/policy.mjs';
import {openaiProvider,anthropicProvider,providerFailureReason} from '@/lib/llm/providers';
import {fetchCompletePages} from '@/lib/market/pagination.mjs';
export type TagRun={status:'paused'|'idle'|'tagged'|'invalid'|'uncertain'|'unverified_max'|'unavailable';count:number};
/** Background entry only. Reader queries never invoke tagging. At most one paid call. */
export async function runPendingNewsTags():Promise<TagRun>{
 const setup=config(process.env);if(!setup)return {status:'paused',count:0};
 const db=adminClient();
 let reservation:string|null=null,trustedUsage=false;
 try{
  const safety=await db.rpc('llm_expire_uncertain');
  if(safety.error)throw Error('Budget safety unavailable');
  if(safety.data!==false)return {status:'paused',count:0};
  const [articleRows,instruments]=await Promise.all([
   db.rpc('news_quality_pending_article'),
   fetchCompletePages((start,end)=>db.from('market_instruments').select('symbol,name',{count:'exact'}).eq('market','NGX').order('symbol').range(start,end),{maxRows:2000}),
  ]);
  if(articleRows.error||!instruments)throw Error('Tagging data unavailable');
  const article=(articleRows.data as PromptArticle[]|null)?.[0];
  if(!article)return {status:'idle',count:0};
  const symbols=new Set<string>(instruments.map(r=>r.symbol)),sectors=new Set<string>(TAG_SECTORS);
  const prompt=makePrompt(article,instruments as Array<{symbol:string;name:string}>);
  const provider=setup.provider==='openai'?openaiProvider:anthropicProvider;
  // Construct everything before the reservation/admission await.
  const request={model:setup.model,key:setup.key,...prompt,requestId:crypto.randomUUID()};
  const maximum=costMicro(setup.price,setup.price.maxInput,MAX_OUTPUT_TOKENS);
  const grant=await db.rpc('llm_reserve_quality',{p_article:article.id,p_provider:setup.provider,p_model:setup.model,p_version:PRICING_VERSION,p_policy_version:TAGGING_POLICY_VERSION,p_context_id:article.context_id??null});
  if(grant.error)throw Error('Budget reservation unavailable');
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
  if(reservation){if(!trustedUsage)try{const maximum=await db.rpc('llm_settle_unverified_max',{p_reservation:reservation,p_reason:providerFailureReason(error)});if(maximum.error)throw Error('Conservative charge unavailable');return {status:'unverified_max',count:0};}catch{/* Accounting unavailable: preserve the existing durable uncertainty fence. */}
   console.error('News tagging paused after an accounting failure');try{const r=await db.rpc('llm_mark_uncertain',{p_reservation:reservation});if(r.error)console.error('LLM uncertainty persistence failed');}catch{console.error('LLM uncertainty persistence failed');}return {status:'uncertain',count:0};}
  return {status:'unavailable',count:0};
 }
}
