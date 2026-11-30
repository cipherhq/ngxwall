import 'server-only';
import {createHash} from 'node:crypto';
import {adminClient} from '@/lib/auth/supabase';
import {emitAlert} from '@/lib/alerts';
import {documentCacheReader,documentCacheForPermit} from './document-cache';
import {ensureNgxPolicy} from './ngx-policy';
import {downloadNgxPdf} from './download.mjs';
import {recordNgxSourceResponse} from './request-permit';
import {extractOfficialPages,officialSummaryText} from './official-document';
import {officialSummaryUrl,officialSharesUrl} from './official-parser.mjs';
import {recoveryDocumentUrl,validateRecoverySummary,recoveryPdfFetch} from './recovery-policy.mjs';
import {parseOfficialShares} from './official-shares-parser.mjs';
import {historicalUniverse,parseHistoricalSummary} from './history-parser.mjs';
import {validateRecoveryProgress,type RecoveryProgress} from './recovery-coordinator.mjs';

type Target={trade_date:string;step:'summary'|'shares'|'import';cache_only:boolean;cache_claim_url:string|null;cache_claim_sha256:string|null;lease_token:string;summary_sha256:string|null;shares_sha256:string|null;identities:Array<{symbol:string;name:string}>|null};
/** A failed database callback is not evidence that a source document is invalid. */
class RecoveryBookkeepingError extends Error {}
const digest=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
export async function startHistoryRecovery(owner:string){
 const r=await adminClient().rpc('market_recovery_start',{p_owner:owner});
 if(r.error||typeof r.data!=='string')throw Error('Recovery activation unavailable');
 return r.data;
}
/** Stored status only. Callers enforce current owner access before reading it. */
export async function recoveryOwnerProgress():Promise<RecoveryProgress>{
 const db=adminClient();const[run,dates,docs,flag]=await Promise.all([
  db.from('market_recovery_run').select('id,activated_at').single(),
  db.from('market_recovery_dates').select('trade_date,status,step,reason,due_at,expires_at,cache_only').order('trade_date'),
  db.from('market_recovery_documents').select('trade_date,document,attempts,cache_checks').order('trade_date').order('document'),
  db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').single(),
 ]);
 if(run.error||dates.error||docs.error||flag.error||!run.data||!dates.data||!docs.data||!flag.data)throw Error('Recovery status unavailable');
 const first=dates.data.find(x=>x.status==='pending'||x.status==='running');
 return validateRecoveryProgress({runId:run.data.id,activated:Boolean(run.data.activated_at),total:3,done:dates.data.filter(x=>x.status==='verified').length,missing:dates.data.filter(x=>x.status==='missing'||x.status==='conflict').length,pending:dates.data.filter(x=>x.status==='pending'||x.status==='running').length,collectionEnabled:flag.data.enabled,nextDueAt:first?(first.status==='running'?first.expires_at:first.due_at):null,dates:dates.data.map(x=>({date:x.trade_date,status:x.status,step:x.step,reason:x.reason,cacheOnly:x.cache_only})),requests:docs.data.reduce((n,x)=>n+x.attempts,0),documents:docs.data.map(x=>({date:x.trade_date,kind:x.document,attempts:x.attempts,cacheChecks:x.cache_checks}))});
}
/** Exactly one claim and at most one outbound policy OR data request, never both.
 * Cached-only October 30 summary has no admission path. All writes use SQL fences.
 */
export async function resumeHistoryRecovery(){
 const started=performance.now(),db=adminClient();
 const rpc=async(name:string,args:Record<string,unknown>={})=>{try{return await db.rpc(name,args);}catch{throw new RecoveryBookkeepingError('Recovery database transport unavailable');}};
 const claim=await rpc('market_recovery_claim');
 if(claim.error)throw Error('Recovery claim unavailable');
 if(!Array.isArray(claim.data)||claim.data.length===0)return;
 if(claim.data.length!==1)throw Error('Recovery claim ambiguous');
 const t=claim.data[0]as Target;
 const cached=async(url:string)=>{
  try{return await documentCacheReader.get(url);}
  catch(error){
   if(error instanceof Error&&error.message==='Invalid cached document')throw Error(t.cache_only?'cached_document_invalid':t.trade_date==='2026-10-30'&&url===officialSummaryUrl(t.trade_date)?'cached_summary_invalid':'invalid_document');
   throw new RecoveryBookkeepingError('Recovery cache read unavailable');
  }
 };
 const stopAfterResponseBookkeepingFailure=async()=>{
  let stopped=false;
  try{const result=await rpc('market_set_ngx_collection',{p_enabled:false});stopped=!result.error&&['draining','stopped'].includes(result.data);}
  catch{console.error('Recovery response safety stop unavailable');}
  const detail=stopped?'Bounded historical recovery response bookkeeping failed. NGX collection stopped for owner review.':'Bounded historical recovery response bookkeeping failed. Its safety stop could not be confirmed; review NGX source controls.';
  try{if(!await emitAlert({kind:'job_failed',detail}))console.error('Recovery bookkeeping notice unavailable');}
  catch{console.error('Recovery bookkeeping notice unavailable');}
 };
 const checkpoint=async(args:Record<string,unknown>)=>{const r=await rpc('market_recovery_checkpoint',{p_date:t.trade_date,p_token:t.lease_token,...args});if(r.error||r.data!==true)throw new RecoveryBookkeepingError('Recovery checkpoint rejected');};
 const summary=async(body:Uint8Array)=>{
  const pages=await extractOfficialPages(body),text=officialSummaryText(pages);
  return validateRecoverySummary(body,text,pages.length,t.trade_date);
 };
 try{
  if(t.step==='import'){
   const[s,shares]=await Promise.all([cached(officialSummaryUrl(t.trade_date)),cached(officialSharesUrl(t.trade_date))]);
   if(!s||!shares||digest(s.body)!==t.summary_sha256||digest(shares.body)!==t.shares_sha256)throw Error('invalid_document');
   const text=await summary(s.body),universe=parseOfficialShares(await extractOfficialPages(shares.body),t.trade_date);
   const identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol})).sort((a,b)=>a.symbol.localeCompare(b.symbol));
   if(JSON.stringify(identities)!==JSON.stringify(t.identities))throw Error('identity_unresolved');
   const{records}=parseHistoricalSummary(text,t.trade_date,{reportDate:t.trade_date,sourceUrl:officialSharesUrl(t.trade_date),bodySha256:digest(shares.body),identities});
   const r=await rpc('market_recovery_import',{p_date:t.trade_date,p_token:t.lease_token,p_records:records});
   if(r.error){
    const reason=r.error.code==='P0001'?({
     'Calendar conflict':'calendar_conflict',
     'Shares evidence changed':'invalid_document','Identity evidence missing':'identity_unresolved','Incomplete universe':'identity_unresolved','Source evidence missing':'invalid_document',
     'Historical identity mismatch':'identity_unresolved','Unresolved historical issuer continuity':'identity_unresolved',
     'Conflicting historical universe':'historical_conflict','Conflicting historical price':'historical_conflict','Verified session conflict':'historical_conflict',
    }as Record<string,string>)[r.error.message]:null;
    if(reason)throw Error(reason);
    throw new RecoveryBookkeepingError('Recovery import unavailable');
   }
   if(typeof r.data!=='number')throw new RecoveryBookkeepingError('Recovery import receipt unavailable');
   return;
  }
  const url=t.trade_date==='2026-10-30'&&t.step==='summary'?officialSummaryUrl(t.trade_date):recoveryDocumentUrl(t.trade_date,t.step);
  let body:Uint8Array|undefined;
  body=(await cached(url))?.body;
  if(t.cache_only&&body&&(url!==t.cache_claim_url||digest(body)!==t.cache_claim_sha256))throw Error('cached_document_invalid');
  if(t.cache_only&&!body)throw Error('cached_document_invalid');
  if(!body){
   if(t.trade_date==='2026-10-30'&&t.step==='summary')throw Error('cached_summary_invalid');
   let policy:{ready:boolean;refreshed:boolean};
   try{policy=await ensureNgxPolicy();}catch{throw new RecoveryBookkeepingError('Recovery policy bookkeeping unavailable');}
   if(policy.refreshed){await checkpoint({p_error:'deferred'});return;}
   if(!policy.ready){await checkpoint({p_error:'policy_unavailable'});return;}
   if(performance.now()-started>20000){await checkpoint({p_error:'deferred'});return;}
   const begun=await rpc('market_recovery_begin_request',{p_date:t.trade_date,p_token:t.lease_token});
   if(begun.error||typeof begun.data!=='string'){await checkpoint({p_error:'deferred'});return;}
   try{body=await downloadNgxPdf(url,recoveryPdfFetch,undefined,documentCacheForPermit(begun.data));}
   catch(error){
    if(error instanceof Error&&['Document cache unavailable','NGX policy state unavailable','NGX policy binding unavailable','NGX policy evidence unavailable'].includes(error.message))throw new RecoveryBookkeepingError('Recovery document bookkeeping unavailable');
    if(error instanceof Error&&error.message==='Invalid cached document')throw Error('invalid_document');
    try{await recordNgxSourceResponse(error,begun.data);}
    catch{
     // If Retry-After/Stop accounting failed, pause the local run and attempt
     // the existing durable global Stop with an operational-failure notice.
     await stopAfterResponseBookkeepingFailure();
     throw new RecoveryBookkeepingError('Recovery response bookkeeping unavailable');
    }
    throw Error(error instanceof Error&&error.message==='NGX request not admitted'?'deferred':error instanceof Error&&error.message==='invalid_document'?'invalid_document':'request_failed');
   }
   finally{const ended=await rpc('market_end_ngx_request',{p_token:begun.data});if(ended.error||ended.data!==true)throw new RecoveryBookkeepingError('Recovery permit release unavailable');}
  }
  if(t.step==='summary'){
   await summary(body);await checkpoint({p_sha:digest(body)});
  }else{
   let identities:Array<{symbol:string;name:string}>;
   try{const universe=parseOfficialShares(await extractOfficialPages(body),t.trade_date);identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol})).sort((a,b)=>a.symbol.localeCompare(b.symbol));historicalUniverse(t.trade_date,{reportDate:t.trade_date,sourceUrl:url,bodySha256:digest(body),identities});}catch{throw Error('identity_unresolved');}
   await checkpoint({p_sha:digest(body),p_identities:identities});
  }
 }catch(error){
  if(error instanceof RecoveryBookkeepingError)throw error;
  const reason=error instanceof Error&&['deferred','request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict','cached_summary_invalid','cached_document_invalid','attempts_exhausted'].includes(error.message)?error.message:'invalid_document';
  await checkpoint({p_error:t.cache_only&&['invalid_document','identity_unresolved','cached_summary_invalid'].includes(reason)?'cached_document_invalid':reason});
 }
}
