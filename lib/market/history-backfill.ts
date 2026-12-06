import 'server-only';
import {ensureNgxPolicy} from './ngx-policy';
import { createHash } from 'node:crypto';
import { adminClient } from '@/lib/auth/supabase';
import { documentCacheReader,documentCacheForPermit } from './document-cache';
import { recordNgxSourceResponse } from './request-permit';
import { downloadNgxPdf } from './download.mjs';
import { officialSharesUrl,officialSummaryUrl,summaryReportDate } from './official-parser.mjs';
import { parseOfficialShares } from './official-shares-parser.mjs';
import { extractOfficialPages,officialSummaryText } from './official-document';
import { historicalUniverse,parseHistoricalSummary } from './history-parser.mjs';
import { reconcileLegacyPrices } from './history-reconcile.mjs';
import { fetchCompletePages } from './pagination.mjs';
import { runHistoryStep,type HistoryTarget } from './history-runner.mjs';

const digest=(body:Uint8Array)=>createHash('sha256').update(body).digest('hex');
export async function startHistoryBackfill(ownerId:string):Promise<string> {
 const result=await adminClient().rpc('market_history_start',{p_owner:ownerId});
 if(result.error || typeof result.data!=='string') throw new Error('History authorization unavailable');
 return result.data;
}

/** Explicit owner recovery reads only the already admitted dated documents.
 * The database independently checks the exact reviewed name/date evidence,
 * preserved attempts and immutable audit before requeueing the import step. */
export async function recoverHistoryIdentity(ownerId:string,date:string):Promise<boolean> {
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid recovery date');
 const [summary,shares]=await Promise.all([
  documentCacheReader.get(officialSummaryUrl(date)),documentCacheReader.get(officialSharesUrl(date)),
 ]);
 if(!summary || !shares) throw new Error('Cached recovery evidence unavailable');
 const universe=parseOfficialShares(await extractOfficialPages(shares.body),date);
 const identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol}));
 const {records}=parseHistoricalSummary(officialSummaryText(await extractOfficialPages(summary.body)),date,{reportDate:date,sourceUrl:officialSharesUrl(date),bodySha256:digest(shares.body),identities});
 const recovered=await adminClient().rpc('market_history_recover_identity',{
  p_owner:ownerId,p_date:date,p_records:records,p_summary_sha:digest(summary.body),p_shares_sha:digest(shares.body),
 });
 if(recovered.error || typeof recovered.data!=='boolean') throw new Error('History recovery unavailable');
 return recovered.data;
}

/** Legacy loaded sessions can avoid an outbound request only when two exact
 * dated, hash-checked source documents fully parse and the complete stored
 * price set equals every raw source field. Cache presence alone proves nothing. */
export async function loadLegacyCompleteHistory(date:string):Promise<{summaryBody:Uint8Array;sharesBody:Uint8Array;identities:Array<{symbol:string;name:string}>}|null> {
 try {
  const [summary,shares]=await Promise.all([documentCacheReader.get(officialSummaryUrl(date)),documentCacheReader.get(officialSharesUrl(date))]);
  if(!summary || !shares)return null;
  const universe=parseOfficialShares(await extractOfficialPages(shares.body),date);
  const identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol})).sort((a,b)=>a.symbol.localeCompare(b.symbol));
  const {records}=parseHistoricalSummary(officialSummaryText(await extractOfficialPages(summary.body)),date,{reportDate:date,sourceUrl:officialSharesUrl(date),bodySha256:digest(shares.body),identities});
  const db=adminClient();
  const rows=await fetchCompletePages((start,end)=>db.from('market_eod_prices').select('market,symbol,currency,trade_date,close,open,high,low,volume,change_pct,market_cap,source_url',{count:'exact'}).eq('market','NGX').eq('trade_date',date).order('symbol').range(start,end),{maxRows:2000});
  if(!rows || !reconcileLegacyPrices(date,records,rows))return null;
  return {summaryBody:summary.body,sharesBody:shares.body,identities};
 } catch {return null;}
}

/** Routes calling this adapter must retain maxDuration=60. Each invocation
 * downloads at most one document. All pacing and attempts are durable SQL. */
export async function resumeHistoryBackfill({lateOnly=false}:{lateOnly?:boolean}={}) {
 const db=adminClient();
 const advance=async(t:HistoryTarget,args:Record<string,unknown>)=>{
  const result=await db.rpc('market_history_advance',{p_date:t.trade_date,p_token:t.lease_token,...args});
  if(result.error || result.data!==true) throw new Error('History progress fence rejected');
 };
 const download=async(t:HistoryTarget,url:string)=>{
  const policy=await ensureNgxPolicy();
  if(!policy.ready)throw new Error('request_failed');
  if(policy.refreshed)throw new Error('deferred');
  const begun=await db.rpc('market_history_begin_request',{p_date:t.trade_date,p_token:t.lease_token});
  if(begun.error || typeof begun.data!=='string') throw new Error('deferred');
  try {
   return await downloadNgxPdf(url,undefined,undefined,documentCacheForPermit(begun.data));
  } catch(error) {
   await recordNgxSourceResponse(error,begun.data);
   if((error as {code?:string})?.code==='ngx_source_denied') {
    const notice=await db.rpc('market_history_alert',{p_date:t.trade_date,p_token:t.lease_token});
    if(notice.error || notice.data!==true) throw new Error('Source denial notice unavailable');
   }
   if(error instanceof Error && error.message==='NGX request not admitted') throw new Error('deferred');
   if(error instanceof Error && /^(?:Invalid cached document|Document cache unavailable|Invalid NGX PDF|NGX 304 without valid cached document)$/.test(error.message)) throw new Error('invalid_document');
   throw new Error('request_failed');
  } finally {
   const ended=await db.rpc('market_end_ngx_request',{p_token:begun.data});
   if(ended.error || ended.data!==true) throw new Error('deferred');
  }
 };
 return runHistoryStep({
  claim:async()=>{
   const result=await db.rpc(lateOnly?'market_history_claim_late':'market_history_claim');
   if(result.error) throw new Error('History claim unavailable');
   if(!Array.isArray(result.data) || result.data.length===0) return null;
   if(result.data.length!==1) throw new Error('History claim ambiguous');
   return result.data[0] as HistoryTarget;
  },
  summary:async t=>{
   const legacy=await loadLegacyCompleteHistory(t.trade_date);
   const body=legacy?.summaryBody ?? await download(t,officialSummaryUrl(t.trade_date));
   try {
    const text=officialSummaryText(await extractOfficialPages(body));
    if(summaryReportDate(text,t.trade_date)!==t.trade_date) throw new Error('Date mismatch');
   } catch { throw new Error('invalid_document'); }
   await advance(t,{p_sha:digest(body)});
  },
  shares:async t=>{
   // Exact-date cached historical evidence is reusable; a modern universe is
   // never supplied to this path. Unverified cached files require conditional
   // source confirmation before they can establish a dated identity set.
   const url=officialSharesUrl(t.trade_date);
   const existing=await db.from('market_historical_identities').select('report_date,source_url,body_sha256,identities').eq('report_date',t.trade_date).maybeSingle();
   if(existing.error) throw new Error('deferred');
   const cached=existing.data ? await documentCacheReader.get(url) : null;
   let body:Uint8Array;
   if(existing.data && cached && digest(cached.body)===existing.data.body_sha256 && existing.data.source_url===url) body=cached.body;
   else {
    const legacy=await loadLegacyCompleteHistory(t.trade_date);
    body=legacy?.sharesBody ?? await download(t,url);
   }
   let identities:Array<{name:string;symbol:string}>;
   try {
    const universe=parseOfficialShares(await extractOfficialPages(body),t.trade_date);
    identities=[...universe.names.entries()].map(([name,matches])=>({name,symbol:matches[0].symbol})).sort((a,b)=>a.symbol.localeCompare(b.symbol));
    historicalUniverse(t.trade_date,{reportDate:t.trade_date,sourceUrl:url,bodySha256:digest(body),identities});
   } catch {throw new Error('identity_unresolved');}
   await advance(t,{p_sha:digest(body),p_identities:identities});
  },
  import:async t=>{
   const [cached,evidence]=await Promise.all([
    documentCacheReader.get(officialSummaryUrl(t.trade_date)),
    db.from('market_historical_identities').select('report_date,source_url,body_sha256,identities').eq('report_date',t.trade_date).maybeSingle(),
   ]);
   if(!cached || digest(cached.body)!==t.summary_sha256) throw new Error('invalid_document');
   if(evidence.error || !evidence.data) throw new Error('identity_unresolved');
   let records;
   try {
    const proof=evidence.data;
    const result=parseHistoricalSummary(officialSummaryText(await extractOfficialPages(cached.body)),t.trade_date,{reportDate:proof.report_date,sourceUrl:proof.source_url,bodySha256:proof.body_sha256,identities:proof.identities});
    records=result.records;
   } catch {throw new Error('identity_unresolved');}
   const imported=await db.rpc('market_history_import',{p_date:t.trade_date,p_token:t.lease_token,p_records:records});
   if(imported.error || typeof imported.data!=='number') throw new Error('historical_conflict');
   return imported.data;
  },
  fail:async(t,reason)=>{await advance(t,{p_error:reason});},
 });
}
