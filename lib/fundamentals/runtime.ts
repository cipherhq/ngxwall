import 'server-only';
import{createHash}from'node:crypto';
import{adminClient}from'@/lib/auth/supabase';
import{emitAlert}from'@/lib/alerts';
import{watDate}from'@/lib/market/validation.mjs';
import{verifiedPolicyCache,type NgxPolicyCache}from'@/lib/market/ngx-policy-fetch.mjs';
import{recordNgxSourceResponse}from'@/lib/market/request-permit';
import{primaryTarget,primaryPolicyAllows}from'./manifest.mjs';
import{fetchPrimaryPdf,PrimaryDeferred,PrimaryControlError,PrimaryDocumentError,PrimaryHttpError}from'./fetch.mjs';
import{primaryRetainedBody}from'./progress';
import{validatePrimaryPdf}from'./pdf';
export class PrimaryBookkeepingError extends Error{}
type Claim={id:string;source_url:string;lease_token:string;cache_only:boolean;attempts:number};
async function policy(){
 const db=adminClient();const[j,c]=await Promise.all([db.from('market_ngx_policy_jobs').select('status,body_sha256,not_published').eq('policy_date',watDate()).maybeSingle(),db.from('market_ngx_policy_cache').select('body_base64,body_sha256,not_published').eq('singleton',true).maybeSingle()]);
 if(j.error||c.error)throw new PrimaryBookkeepingError('Primary policy storage unavailable');
 if(!j.data||j.data.status!=='ready'||!c.data||j.data.body_sha256!==c.data.body_sha256||j.data.not_published!==c.data.not_published)return null;
 try{verifiedPolicyCache(c.data as NgxPolicyCache);}catch{return null;}return c.data as NgxPolicyCache;
}
/** One fenced step, one exact download at most. Policy evidence is read-only;
 * ordinary shared jobs retain their sole once/day preflight path/allowance. */
export async function runPrimaryStep(deadline=Date.now()+55_000){
 if(!Number.isFinite(deadline)||deadline>Date.now()+55_000||Date.now()>=deadline)throw new PrimaryBookkeepingError('Primary original deadline elapsed');
 const db=adminClient();
 const checkDeadline=()=>{if(Date.now()>=deadline-1000)throw new PrimaryBookkeepingError('Primary original deadline elapsed');};
 const rpc=async(name:string,args:Record<string,unknown>={})=>{try{const r=await db.rpc(name,args);if(r.error)throw new PrimaryBookkeepingError('Primary database operation unavailable');return r.data;}catch(error){if(error instanceof PrimaryBookkeepingError)throw error;throw new PrimaryBookkeepingError('Primary database transport unavailable');}};
 const rows=await rpc('primary_claim');if(!Array.isArray(rows)||rows.length>1)throw new PrimaryBookkeepingError('Primary claim unavailable');if(!rows.length)return;const t=rows[0]as Claim;
 const target=primaryTarget(t.id);if(!target||target.url!==t.source_url)throw new PrimaryBookkeepingError('Primary manifest changed');
 const args={p_target:t.id,p_token:t.lease_token};let permit:string|null=null;
 const validateSaved=async()=>{
  checkDeadline();const sealed=await rpc('primary_capture_seal',args);if(typeof sealed!=='boolean')throw new PrimaryBookkeepingError('Primary seal receipt unavailable');if(!sealed)return;
  checkDeadline();let retained;try{retained=await primaryRetainedBody(t.id);}catch{throw new PrimaryBookkeepingError('Primary retained storage unavailable');}let pages:number;
  try{checkDeadline();pages=await validatePrimaryPdf(retained.body,deadline);checkDeadline();}catch(error){if(error instanceof PrimaryDocumentError&&['pdf_invalid','page_limit','text_extraction_limit'].includes(error.reason)){checkDeadline();if(await rpc('primary_validate_source',{...args,p_sha:retained.sha256,p_pages:null,p_reason:error.reason})!==true)throw new PrimaryBookkeepingError('Primary validation receipt unavailable');return;}throw new PrimaryBookkeepingError('Primary validation deferred');}
  if(await rpc('primary_validate_source',{...args,p_sha:retained.sha256,p_pages:pages,p_reason:null})!==true)throw new PrimaryBookkeepingError('Primary validation receipt unavailable');
 };
 if(t.cache_only){await validateSaved();return;}
 const current=await policy();if(!current){if(await rpc('primary_defer',{...args,p_reason:'policy_unavailable'})!==true)throw new PrimaryBookkeepingError('Primary policy defer unavailable');return;}
 if(Date.now()>deadline-35_000){if(await rpc('primary_defer',{...args,p_reason:'deferred'})!==true)throw new PrimaryBookkeepingError('Primary defer unavailable');return;}
 const begun=await rpc('primary_begin_request',args);if(begun!==null&&typeof begun!=='string')throw new PrimaryBookkeepingError('Primary begin acknowledgment unavailable');if(begun===null){if(await rpc('primary_defer',{...args,p_reason:'deferred'})!==true)throw new PrimaryBookkeepingError('Primary defer unavailable');return;}const requestToken:string=begun;permit=requestToken;
 try{
  let result;let deferReason:'policy_unavailable'|'pacing'|'deferred'='policy_unavailable';
  try{result=await fetchPrimaryPdf(target.url,{deadlineAt:deadline-5000,admit:async signal=>{
   const check=()=>{if(signal.aborted||Date.now()>deadline-35_000)throw new PrimaryBookkeepingError('Primary admission deadline');};check();const latest=await policy();check();if(!latest)return false;const allowed=primaryPolicyAllows(latest,target.url);
   const bound=await rpc('market_bind_ngx_policy',{p_token:permit,p_url:target.url,p_sha256:latest.body_sha256,p_allowed:allowed});check();if(typeof bound!=='boolean')throw new PrimaryBookkeepingError('Primary binding acknowledgment unavailable');if(!allowed||!bound)return false;deferReason='pacing';
   const admitted=await rpc('market_admit_ngx_document',{p_token:permit,p_url:target.url});check();if(admitted!==null&&admitted!==permit)throw new PrimaryBookkeepingError('Primary admission acknowledgment unavailable');return admitted===permit;
  }});}catch(error){
   if(error instanceof PrimaryControlError)throw new PrimaryBookkeepingError('Primary admission unavailable');
   if(error instanceof PrimaryDeferred){if(error.message==='Source deadline elapsed')deferReason='deferred';if(await rpc('primary_defer',{...args,p_reason:deferReason})!==true)throw new PrimaryBookkeepingError('Primary defer acknowledgment unavailable');return;}
   if(!(error instanceof PrimaryDocumentError))throw new PrimaryBookkeepingError('Primary acquisition unavailable');
   if(await rpc('primary_source_error',{...args,p_reason:error.reason,p_status:error.status})!==true)throw new PrimaryBookkeepingError('Primary source receipt unavailable');
   if(error instanceof PrimaryHttpError)try{await recordNgxSourceResponse(error,requestToken);}catch{
    try{const stopped=await db.rpc('market_set_ngx_collection',{p_enabled:false});if(stopped.error)console.error('Primary response safety Stop unavailable');}catch{console.error('Primary response safety Stop unavailable');}
    try{await emitAlert({kind:'job_failed',detail:'Primary disclosure response bookkeeping failed. Review NGX source controls and saved request provenance.'});}catch{console.error('Primary response notice unavailable');}throw new PrimaryBookkeepingError('Primary response bookkeeping unavailable');
   }
   if(error instanceof PrimaryHttpError&&error.code==='ngx_source_denied')return; // Shared Stop already fenced all later writes.
   if(await rpc('primary_fail',{...args,p_reason:error.reason})!==true)throw new PrimaryBookkeepingError('Primary failure checkpoint unavailable');return;
  }
  checkDeadline();if(await rpc('primary_capture_open',{...args,p_request:permit,p_sha:result.sha256,p_bytes:result.bytes,p_status:result.status,p_media:result.media,p_started:result.startedAt,p_completed:result.completedAt})!==true)throw new PrimaryBookkeepingError('Primary capture marker unavailable');
  for(let at=0,sequence=1;at<result.body.length;at+=1048576,sequence++){
   if(Date.now()>=deadline-1000)throw new PrimaryBookkeepingError('Primary retention deferred');const bytes=result.body.subarray(at,at+1048576);
   if(await rpc('primary_capture_chunk',{...args,p_request:permit,p_sequence:sequence,p_body:Buffer.from(bytes).toString('base64'),p_sha:createHash('sha256').update(bytes).digest('hex')})!==true)throw new PrimaryBookkeepingError('Primary chunk receipt unavailable');
  }
  await validateSaved();
 }finally{if(permit&&await rpc('market_end_ngx_request',{p_token:permit})!==true)throw new PrimaryBookkeepingError('Primary permit release unavailable');}
}
