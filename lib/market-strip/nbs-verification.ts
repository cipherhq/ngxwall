import 'server-only';
import{adminClient}from'@/lib/auth/supabase';
import{fetchVerificationDocument,NBS_VERIFICATION_URLS}from'./nbs-verification-fetch.mjs';
import{SourceError,robotsAllows,retrySeconds}from'./source-fetch.mjs';
import{discoverNbsRelease,readNbsZipDocuments,parseNbsWorkbook}from'./parsers.mjs';
import{extractOfficialPages,officialSummaryText}from'@/lib/market/official-document';
import{watDate}from'@/lib/market/validation.mjs';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
/** Exactly one owner-started pipeline. No HTTP continuation or retry. */
export async function verifyNbsOnce(actor:string,deadlineAt:number):Promise<'success'|'failed'|'unavailable'>{
 if(!uuid.test(actor)||!Number.isFinite(deadlineAt)||Date.now()>=deadlineAt)return'unavailable';
 const db=adminClient(),claim=await db.rpc('strip_claim_nbs_verification',{p_actor:actor,p_deadline:new Date(deadlineAt).toISOString()});
 if(claim.error||!Array.isArray(claim.data)||claim.data.length!==1)return'unavailable';
 const token=claim.data[0]?.token,dbDeadline=Date.parse(claim.data[0]?.deadline_at);
 if(typeof token!=='string'||!uuid.test(token)||!Number.isFinite(dbDeadline))return'unavailable';
 const deadline=Math.min(deadlineAt,dbDeadline);let policySha:string|null=null,catalogSha:string|null=null;
 try{
  const get=async(role:'robots'|'catalog'|'release',url:string,allowed=false)=>{
   let request:string|null=null;
   const doc=await fetchVerificationDocument(role,url,{deadlineAt:deadline,admit:async target=>{const grant=await db.rpc('strip_admit_nbs_verification',{p_actor:actor,p_token:token,p_role:role,p_url:target,p_policy_sha:policySha,p_catalog_sha:catalogSha,p_allowed:allowed});if(grant.error||typeof grant.data!=='string'||!uuid.test(grant.data))return false;request=grant.data;return true;}});
   const stored=await db.rpc('strip_store_nbs_verification',{p_actor:actor,p_token:token,p_request:request,p_body:Buffer.from(doc.body).toString('base64'),p_sha:doc.sha,p_status:doc.status,p_content_type:doc.contentType,p_etag:doc.etag,p_last_modified:doc.lastModified,p_retry_after:doc.retryAfter});
   if(stored.error||stored.data!==true)throw new SourceError('fetch_failed');
   // Semantic failure occurs only after the complete response is durable.
   if(doc.status!==200&&!(role==='robots'&&doc.status===404))throw new SourceError([401,403].includes(doc.status)?'source_denied':doc.status===429?'throttled':'fetch_failed',doc.status===429?retrySeconds(doc.retryAfter):0);
   const type=doc.contentType?.split(';',1)[0].trim().toLowerCase();
   if(doc.status===200&&((role==='robots'&&type!=='text/plain')||(role==='catalog'&&type!=='text/html')||(role==='release'&&!['application/zip','application/octet-stream','application/x-zip-compressed'].includes(type??''))))throw new SourceError('invalid_document');
   return doc;
  };
  const policy=await get('robots',NBS_VERIFICATION_URLS.robots);policySha=policy.sha;
  const text=policy.status===404?'':new TextDecoder('utf-8',{fatal:true}).decode(policy.body);
  const allows=(url:string)=>policy.status===404||robotsAllows(text,url);
  if(!allows(NBS_VERIFICATION_URLS.catalog))throw new SourceError('source_denied');
  const catalog=await get('catalog',NBS_VERIFICATION_URLS.catalog,true);catalogSha=catalog.sha;
  const release=discoverNbsRelease(new TextDecoder('utf-8',{fatal:true}).decode(catalog.body),watDate());
  if(!allows(release.sourceUrl))throw new SourceError('source_denied');
  const report=await get('release',release.sourceUrl,true),documents=readNbsZipDocuments(report.body);
  const pdfText=officialSummaryText(await extractOfficialPages(documents.pdf));
  const records=parseNbsWorkbook(documents.xlsx,release,pdfText,watDate());
  if(Date.now()>=deadline)throw new SourceError('fetch_failed');
  const saved=await db.rpc('strip_finish_nbs_verification',{p_actor:actor,p_token:token,p_records:records,p_error:null,p_backoff:0});
  if(saved.error||saved.data!==true)throw new SourceError('invalid_document');
  return'success';
 }catch(error){
  const failure=error instanceof SourceError?error:new SourceError('invalid_document');
  const done=await db.rpc('strip_finish_nbs_verification',{p_actor:actor,p_token:token,p_records:null,p_error:failure.category,p_backoff:failure.backoff});
  if(done.error||done.data!==true)console.error('NBS verification outcome unavailable');
  return'failed';
 }
}
/** Explicit owner finalization of an expired invocation; never invokes HTTP. */
export async function finalizeExpiredNbsVerification(actor:string):Promise<boolean>{
 const db=adminClient(),state=await db.from('strip_nbs_verification').select('token,status,deadline_at').eq('actor_id',actor).maybeSingle();
 if(state.error||!state.data||state.data.status!=='running'||Date.parse(state.data.deadline_at)>Date.now())return false;
 const result=await db.rpc('strip_finish_nbs_verification',{p_actor:actor,p_token:state.data.token,p_records:null,p_error:'fetch_failed',p_backoff:0});
 return !result.error&&result.data===true;
}
