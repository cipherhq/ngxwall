import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {downloadNgxPdf} from '@/lib/market/download.mjs';
import {documentCacheForPermit} from '@/lib/market/document-cache';
import {loadDailyDocument} from '@/lib/market/daily-documents';
import {ensureNgxPolicy} from '@/lib/market/ngx-policy';
import {recordNgxSourceResponse} from '@/lib/market/request-permit';
import {extractOfficialPages,officialSummaryText} from '@/lib/market/official-document';
import {officialCoverpageUrl,parseNgxCoverpage} from './parsers.mjs';
import {createHash} from 'node:crypto';

type BootstrapStatus='success'|'deferred'|'unavailable'|'failed';
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
/** Owner-only caller supplies its verified actor ID, never a source URL/date.
 * The database freezes the sole target and fences every attempt/publication. */
export async function bootstrapNgxIndices(actor:string):Promise<{status:BootstrapStatus}> {
 if(!uuid.test(actor))return {status:'unavailable'};
 const db=adminClient();
 const claimed=await db.rpc('strip_claim_ngx_bootstrap',{p_actor:actor});
 if(claimed.error||!Array.isArray(claimed.data)||claimed.data.length!==1)return {status:'unavailable'};
 const target=claimed.data[0] as {trade_date?:unknown;token?:unknown};
 if(typeof target.trade_date!=='string'||typeof target.token!=='string'||!uuid.test(target.token))return {status:'unavailable'};
 const date=target.trade_date,token=target.token;
 let url:string;
 try{url=officialCoverpageUrl(date);}catch{return {status:'unavailable'};}
 const finish=async(error:'fetch_failed'|'invalid_document'|'deferred')=>{
  const result=await db.rpc('strip_finish_ngx_bootstrap',{p_date:date,p_token:token,p_records:null,p_sha:null,p_error:error});
  return !result.error&&result.data===true;
 };
 let parsed=false,category:'fetch_failed'|'invalid_document'='invalid_document';
 try{
  const cached=await loadDailyDocument(date,'coverpage');
  let body:Uint8Array;
  if(cached){body=cached.body;}
  else{
   // Policy preflight belongs only to a new source request. Exact cached
   // recovery must remain offline, including after the WAT policy day rolls.
 let policy:{ready:boolean;refreshed:boolean};
 try{policy=await ensureNgxPolicy();}catch{return {status:'unavailable'};}
 if(!policy.ready){await finish('deferred');return {status:'unavailable'};}
 // Policy refresh owns this bounded invocation; it grants no data request.
 if(policy.refreshed)return {status:await finish('deferred')?'deferred':'unavailable'};
   category='fetch_failed';
   const begun=await db.rpc('strip_begin_ngx_bootstrap',{p_date:date,p_token:token});
   if(begun.error)return {status:'unavailable'};
   if(typeof begun.data!=='string'){
    const history=await db.from('market_ngx_request_history').select('id').eq('kind','bootstrap').eq('trade_date',date).eq('document','coverpage').limit(1);
    if(history.error||history.data?.length)return {status:'unavailable'};
    return {status:await finish('deferred')?'deferred':'unavailable'};
   }
   const permit=begun.data;
   try{body=await downloadNgxPdf(url,undefined,undefined,documentCacheForPermit(permit));}
   catch(error){await recordNgxSourceResponse(error,permit);throw error;}
   finally{
    const ended=await db.rpc('market_end_ngx_request',{p_token:permit});
    if(ended.error||ended.data!==true)throw Error('Bootstrap permit release unavailable');
   }
  }
  category='invalid_document';
  const records=parseNgxCoverpage(officialSummaryText(await extractOfficialPages(body)),date);
  parsed=true;
  const completed=await db.rpc('strip_finish_ngx_bootstrap',{p_date:date,p_token:token,p_records:records,p_sha:createHash('sha256').update(body).digest('hex'),p_error:null});
  // A publication/fence failure after parsing preserves exact downloaded proof
  // for a later offline recovery; it must not manufacture a source retry.
  return {status:!completed.error&&completed.data===true?'success':'unavailable'};
 }catch(error){
  if(parsed)return {status:'unavailable'};
  if(category==='fetch_failed'){
   const history=await db.from('market_ngx_request_history').select('id').eq('kind','bootstrap').eq('trade_date',date).eq('document','coverpage').limit(1);
   if(history.error)return {status:'unavailable'};
   if(!history.data?.length){
    if(error instanceof Error&&error.message==='NGX request not admitted')return {status:await finish('deferred')?'deferred':'unavailable'};
    return {status:'unavailable'};
   }
   // A durable successful download may have completed before its worker or
   // permit release failed. Preserve it for offline recovery, never refetch.
   try{if(await loadDailyDocument(date,'coverpage'))return {status:'unavailable'};}catch{return {status:'unavailable'};}
  }
  return {status:await finish(category)?'failed':'unavailable'};
 }
}
