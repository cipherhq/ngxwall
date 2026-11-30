import 'server-only';
import {createHash} from 'node:crypto';
import {adminClient} from '@/lib/auth/supabase';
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

type Target={trade_date:string;step:'summary'|'shares'|'import';lease_token:string;summary_sha256:string|null;shares_sha256:string|null;identities:Array<{symbol:string;name:string}>|null};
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
  db.from('market_recovery_dates').select('trade_date,status,step,reason,due_at,expires_at').order('trade_date'),
  db.from('market_recovery_documents').select('trade_date,document,attempts').order('trade_date').order('document'),
  db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').single(),
 ]);
 if(run.error||dates.error||docs.error||flag.error||!run.data||!dates.data||!docs.data||!flag.data)throw Error('Recovery status unavailable');
 const first=dates.data.find(x=>x.status==='pending'||x.status==='running');
 return validateRecoveryProgress({runId:run.data.id,activated:Boolean(run.data.activated_at),total:3,done:dates.data.filter(x=>x.status==='verified').length,missing:dates.data.filter(x=>x.status==='missing'||x.status==='conflict').length,pending:dates.data.filter(x=>x.status==='pending'||x.status==='running').length,collectionEnabled:flag.data.enabled,nextDueAt:first?(first.status==='running'?first.expires_at:first.due_at):null,dates:dates.data.map(x=>({date:x.trade_date,status:x.status,step:x.step,reason:x.reason})),requests:docs.data.reduce((n,x)=>n+x.attempts,0),documents:docs.data.map(x=>({date:x.trade_date,kind:x.document,attempts:x.attempts}))});
}
/** Exactly one claim and at most one outbound policy OR data request, never both.
 * Cached-only October 30 summary has no admission path. All writes use SQL fences.
 */
export async function resumeHistoryRecovery(){
 const started=performance.now(),db=adminClient();
 const claim=await db.rpc('market_recovery_claim');
 if(claim.error)throw Error('Recovery claim unavailable');
 if(!Array.isArray(claim.data)||claim.data.length===0)return;
 if(claim.data.length!==1)throw Error('Recovery claim ambiguous');
 const t=claim.data[0]as Target;
 const checkpoint=async(args:Record<string,unknown>)=>{const r=await db.rpc('market_recovery_checkpoint',{p_date:t.trade_date,p_token:t.lease_token,...args});if(r.error||r.data!==true)throw Error('Recovery checkpoint rejected');};
 const summary=async(body:Uint8Array)=>{
  const pages=await extractOfficialPages(body),text=officialSummaryText(pages);
  return validateRecoverySummary(body,text,pages.length,t.trade_date);
 };
 try{
  if(t.step==='import'){
   const[s,shares]=await Promise.all([documentCacheReader.get(officialSummaryUrl(t.trade_date)),documentCacheReader.get(officialSharesUrl(t.trade_date))]);
   if(!s||!shares||digest(s.body)!==t.summary_sha256||digest(shares.body)!==t.shares_sha256)throw Error('invalid_document');
   const text=await summary(s.body),universe=parseOfficialShares(await extractOfficialPages(shares.body),t.trade_date);
   const identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol})).sort((a,b)=>a.symbol.localeCompare(b.symbol));
   if(JSON.stringify(identities)!==JSON.stringify(t.identities))throw Error('identity_unresolved');
   const{records}=parseHistoricalSummary(text,t.trade_date,{reportDate:t.trade_date,sourceUrl:officialSharesUrl(t.trade_date),bodySha256:digest(shares.body),identities});
   const r=await db.rpc('market_recovery_import',{p_date:t.trade_date,p_token:t.lease_token,p_records:records});
   if(r.error||typeof r.data!=='number')throw Error('historical_conflict');
   return;
  }
  const url=t.trade_date==='2026-10-30'&&t.step==='summary'?officialSummaryUrl(t.trade_date):recoveryDocumentUrl(t.trade_date,t.step);
  let body:Uint8Array|undefined;
  try{body=(await documentCacheReader.get(url))?.body;}catch{throw Error(t.trade_date==='2026-10-30'&&t.step==='summary'?'cached_summary_invalid':'invalid_document');}
  if(!body){
   if(t.trade_date==='2026-10-30'&&t.step==='summary')throw Error('cached_summary_invalid');
   const policy=await ensureNgxPolicy();
   if(policy.refreshed){await checkpoint({p_error:'deferred'});return;}
   if(!policy.ready){await checkpoint({p_error:'policy_unavailable'});return;}
   if(performance.now()-started>20000){await checkpoint({p_error:'deferred'});return;}
   const begun=await db.rpc('market_recovery_begin_request',{p_date:t.trade_date,p_token:t.lease_token});
   if(begun.error||typeof begun.data!=='string'){await checkpoint({p_error:'deferred'});return;}
   try{body=await downloadNgxPdf(url,recoveryPdfFetch,undefined,documentCacheForPermit(begun.data));}
   catch(error){await recordNgxSourceResponse(error,begun.data);throw Error(error instanceof Error&&error.message==='NGX request not admitted'?'deferred':error instanceof Error&&error.message==='invalid_document'?'invalid_document':'request_failed');}
   finally{const ended=await db.rpc('market_end_ngx_request',{p_token:begun.data});if(ended.error||ended.data!==true)throw Error('Recovery permit release unavailable');}
  }
  if(t.step==='summary'){
   await summary(body);await checkpoint({p_sha:digest(body)});
  }else{
   let identities:Array<{symbol:string;name:string}>;
   try{const universe=parseOfficialShares(await extractOfficialPages(body),t.trade_date);identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol})).sort((a,b)=>a.symbol.localeCompare(b.symbol));historicalUniverse(t.trade_date,{reportDate:t.trade_date,sourceUrl:url,bodySha256:digest(body),identities});}catch{throw Error('identity_unresolved');}
   await checkpoint({p_sha:digest(body),p_identities:identities});
  }
 }catch(error){
  const reason=error instanceof Error&&['deferred','request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict','cached_summary_invalid'].includes(error.message)?error.message:'invalid_document';
  await checkpoint({p_error:reason});
 }
}
