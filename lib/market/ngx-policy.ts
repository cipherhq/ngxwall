import 'server-only';
import{adminClient}from'@/lib/auth/supabase';
import{watDate}from'./validation.mjs';
import{fetchNgxPolicy,ngxPolicyAllows,verifiedPolicyCache,NgxPolicyDeferred,NgxPolicyError,type NgxPolicyCache}from'./ngx-policy-fetch.mjs';
async function currentPolicy(){
 const db=adminClient(),day=watDate();
 const[job,cache]=await Promise.all([db.from('market_ngx_policy_jobs').select('status,body_sha256,not_published').eq('policy_date',day).maybeSingle(),db.from('market_ngx_policy_cache').select('body_base64,body_sha256,etag,last_modified,not_published').eq('singleton',true).maybeSingle()]);
 if(job.error||cache.error)throw Error('NGX policy state unavailable');
 if(job.data?.status!=='ready')return{ready:false,cache:cache.data as NgxPolicyCache|null,day};
 if(!cache.data||job.data.body_sha256!==cache.data.body_sha256||job.data.not_published!==cache.data.not_published)throw Error('NGX policy evidence unavailable');
 verifiedPolicyCache(cache.data);return{ready:true,cache:cache.data as NgxPolicyCache,day};
}
/** Trusted source jobs only. A refreshed metadata request ends this invocation's
 * network stage; callers defer their data request to a later fenced invocation. */
export async function ensureNgxPolicy(allowRefresh=true,crossdayRecovery=false):Promise<{ready:boolean;refreshed:boolean}>{
 const db=adminClient();let permit:string|null=null,day:string|null=null,token:string|null=null,admitted=false;
 try{
  const prior=await currentPolicy();if(prior.ready)return{ready:true,refreshed:false};if(!allowRefresh)return{ready:false,refreshed:false};
  const claim=await db.rpc('market_claim_ngx_policy');if(claim.error)throw Error('NGX policy claim unavailable');
  const row=Array.isArray(claim.data)&&claim.data.length===1?claim.data[0]:null;
  if(!row||typeof row.policy_date!=='string'||typeof row.token!=='string')return{ready:false,refreshed:false};
  day=row.policy_date;token=row.token;
  const begun=await db.rpc('market_begin_ngx_policy',{p_date:day,p_token:token});if(begun.error||typeof begun.data!=='string')return{ready:false,refreshed:false};permit=begun.data;
  const result=await fetchNgxPolicy({cached:prior.cache,admit:async()=>{const grant=await db.rpc(crossdayRecovery?'market_admit_dec1_crossday_policy_document':'market_admit_ngx_policy_document',{p_token:permit});admitted=!grant.error&&grant.data===permit;return admitted;}});
  const saved=await db.rpc('market_finish_ngx_policy',{p_date:day,p_token:token,p_body:Buffer.from(result.body).toString('base64'),p_sha256:result.sha,p_etag:result.etag,p_last_modified:result.lastModified,p_not_published:result.notPublished});
  if(saved.error||saved.data!==true)throw new NgxPolicyError('invalid_document');
  return{ready:true,refreshed:true};
 }catch(error){
  if(error instanceof NgxPolicyDeferred)return{ready:false,refreshed:false};
  if(day&&token){const failure=error instanceof NgxPolicyError?error:new NgxPolicyError('invalid_document');const failed=await db.rpc('market_fail_ngx_policy',{p_date:day,p_token:token,p_category:failure.category,p_backoff:failure.backoff});if(failed.error||failed.data!==true)console.error('NGX policy failure fence unavailable');}
  else console.error('NGX policy unavailable');
  return{ready:false,refreshed:admitted};
 }finally{if(permit){const ended=await db.rpc('market_end_ngx_request',{p_token:permit});if(ended.error||ended.data!==true)throw Error('NGX policy permit release unavailable');}}
}
/** Parses only hash-checked current-day policy and binds that exact URL/hash
 * durably to the permit. The final data CAS independently checks the binding. */
export async function authorizeNgxUrl(permit:string,url:string):Promise<boolean>{
 const current=await currentPolicy();if(!current.ready||!current.cache)return false;
 const allowed=ngxPolicyAllows(current.cache,url);
 const bound=await adminClient().rpc('market_bind_ngx_policy',{p_token:permit,p_url:url,p_sha256:current.cache.body_sha256,p_allowed:allowed});
 if(bound.error)throw Error('NGX policy binding unavailable');
 return allowed&&bound.data===true;
}
