import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {createHash} from 'node:crypto';
import {ensureNgxPolicy,authorizeNgxUrl} from './ngx-policy';
import {recordNgxSourceResponse} from './request-permit';
import {fetchPublicationIndex,NGX_PUBLICATION_INDEX_URL,PublicationIndexError,type PublicationCache} from './publication-index.mjs';

/** Trusted cron only. Database time selects one current slot; no caller URL,
 * date, override, retry loop or source request is accepted from a page read. */
export async function runPublicationCheck(deadlineAt?:number):Promise<boolean>{
 const db=adminClient();
 const setting=await db.from('market_publication_settings').select('enabled').eq('singleton',true).maybeSingle();
 if(setting.error)throw Error('Publication setting unavailable');
 if(!setting.data?.enabled)return false;
 const claim=await db.rpc('market_claim_publication_check');if(claim.error)throw Error('Publication claim unavailable');
 const row=Array.isArray(claim.data)&&claim.data.length===1?claim.data[0]:null;if(!row)return false;
 const evening=row.slot==='dec1-evening';
 if(evening&&(!deadlineAt||Date.now()+30000>=deadlineAt))return false;
 const policy=await ensureNgxPolicy(!evening);if(!policy.ready||policy.refreshed)return false;
 let permit:string|null=null,admitted=false;
 try{
  const cached=await db.from('market_publication_cache').select('body_base64,body_sha256,etag,last_modified').eq('singleton',true).maybeSingle();if(cached.error)throw Error('Publication cache unavailable');
  const begun=await db.rpc('market_begin_publication_check',{p_date:row.trade_date,p_slot:row.slot,p_token:row.token});if(begun.error||typeof begun.data!=='string')return false;permit=begun.data;
  const result=await fetchPublicationIndex({date:row.late_target??row.trade_date,cached:cached.data as PublicationCache|null,admit:async()=>{
   if(evening&&(!deadlineAt||Date.now()+30000>=deadlineAt))return false;
   if(!permit||!await authorizeNgxUrl(permit,NGX_PUBLICATION_INDEX_URL))return false;
   if(evening&&(!deadlineAt||Date.now()+30000>=deadlineAt))return false;
   const grant=await db.rpc('market_admit_ngx_request',{p_token:permit});admitted=!grant.error&&grant.data===permit;return admitted;
  }});
  const saved=await db.rpc('market_finish_publication_check',{p_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_body:Buffer.from(result.body).toString('base64'),p_sha:createHash('sha256').update(result.body).digest('hex'),p_etag:result.etag,p_modified:result.lastModified,p_http_status:result.httpStatus,p_revalidated:result.revalidated});
  if(saved.error||saved.data!==true)throw Error('Publication receipt unavailable');
  return true;
 }catch(error){
  const failure=error instanceof PublicationIndexError?error:new PublicationIndexError('persistence');
  // Safe finite diagnostics only; never log JSON, URLs, headers or raw errors.
  console.error('NGX publication check failed',{category:failure.category,httpStatus:failure.httpStatus});
  if(admitted){
   const saved=await db.rpc('market_finish_publication_check',{p_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_body:null,p_sha:null,p_etag:null,p_modified:null,p_error:failure.category,p_http_status:failure.httpStatus,p_revalidated:false});
   if(saved.error||saved.data!==true)console.error('NGX publication failure receipt unavailable');
  }
  if(permit)await recordNgxSourceResponse(failure,permit);
  if(failure.category==='admission')return false;
  throw Error('Publication check unavailable');
 }finally{
  if(permit){const ended=await db.rpc('market_end_ngx_request',{p_token:permit});if(ended.error||ended.data!==true)throw Error('Publication permit release unavailable');}
 }
}
