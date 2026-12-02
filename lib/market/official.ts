import 'server-only';
import {emitAlert} from '@/lib/alerts';
import {dec1EveningSource} from './dec1-evening.mjs';
import {applyLatestCachedSectors} from './sector-provenance';
import { adminClient } from '@/lib/auth/supabase';
import { officialSummaryUrl, officialSharesUrl, summaryReportDate, UnknownNgxInstrumentError } from './official-parser.mjs';
import { isEodDateReady } from './validation.mjs';

import {annotateNgxFailure,ngxFailureDiagnostic,observeNgxFailure,annotateNgxStage} from './failure-diagnostic.mjs';
import { downloadNgxPdf } from './download.mjs';
import { parseOfficialShares, type SharesItem } from './official-shares-parser.mjs';
import { fetchCompletePages } from './pagination.mjs';
import { documentCacheForPermit, getRecentSharesReport } from '@/lib/market/document-cache';
import { withNgxRequestPermit } from '@/lib/market/request-permit';
import { resolveOfficialRecordsDetailed } from './official-universe.mjs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {loadDailyDocument as readDailyDocument,markDailyDocument as writeDailyDocument} from './daily-documents';
const loadDailyDocument=(...args:Parameters<typeof readDailyDocument>)=>observeNgxFailure('cache',()=>readDailyDocument(...args));
const markDailyDocument=(...args:Parameters<typeof writeDailyDocument>)=>observeNgxFailure('persistence',()=>writeDailyDocument(...args));

export class NgxDeferredError extends Error { readonly code='ngx_deferred'; }

async function extractPages(bytes:Uint8Array):Promise<SharesItem[][]> {
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Next may compile require.resolve to a numeric module id. Resolve the
  // explicitly traced runtime font assets from the deployed project root.
  const packageRoot=join(process.cwd(),'node_modules/pdfjs-dist');
  const task=getDocument({data:bytes,disableFontFace:true,useSystemFonts:false,stopAtErrors:true,standardFontDataUrl:join(packageRoot,'standard_fonts/')});
  const pdf=await task.promise;
  try {
    if(pdf.numPages<1 || pdf.numPages>60) throw annotateNgxFailure(new Error('Invalid NGX page count'),'pdf_invalid_or_size');
    const pages:SharesItem[][]=[];
    for(let n=1;n<=pdf.numPages;n++) {
      const page=await pdf.getPage(n); const content=await page.getTextContent();
      const items:SharesItem[]=[];
      for(const item of content.items) {
        if (!('str' in item) || !('transform' in item) || !item.str.trim()) continue;
        items.push({x:item.transform[4],y:item.transform[5],text:item.str.trim()});
      }
      pages.push(items); page.cleanup();
    }
    return pages;
  } finally { await task.destroy(); }
}
function summaryText(pages:SharesItem[][]):string {
 return pages.map(items=>{
  const lines=new Map<number,Array<{x:number;text:string}>>();
  for(const item of items) {const y=Math.round(item.y*2)/2;const row=lines.get(y)||[];row.push(item);lines.set(y,row)}
  return [...lines.entries()].sort((a,b)=>b[0]-a[0]).map(([,items])=>items.sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ').replace(/\s+/g,' ').trim()).join('\n');
 }).join('\n');
}
/** Private entry point for a trusted scheduler. Never called from public paths.
 * Requires a verified calendar date and enabled source-rights gate. */
export type OfficialImportResult = {count:number;tradeDate:string;mutualFundsSkipped:number};
export function importOfficialEod(date:string,slot:string,token:string):Promise<number | 'no_session'>;
export function importOfficialEod(date:string,slot:string,token:string,includeMetadata:false,bundle:true,publicationRequired?:boolean):Promise<number | 'no_session'>;
export function importOfficialEod(date:string,slot:string,token:string,includeMetadata:false,bundle:false,publicationRequired:true,phaseDeadlineAt?:number):Promise<number | 'no_session'>;
export function importOfficialEod(date:string,slot:string,token:string,includeMetadata:true):Promise<OfficialImportResult | 'no_session'>;
export async function importOfficialEod(date:string,slot:string,token:string,includeMetadata=false,bundle=false,publicationRequired=false,phaseDeadlineAt?:number):Promise<number | OfficialImportResult | 'no_session'> {
  let stage='preconditions';
  try {
  const url=officialSummaryUrl(date), db=adminClient();
  const evening=dec1EveningSource(date,slot);
  const phaseBudget=()=>{if(evening&&(!phaseDeadlineAt||Date.now()+30000>=phaseDeadlineAt))throw new NgxDeferredError('Evening phase deferred');};
  const [flag,calendar]=await Promise.all([
    db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle(),
    db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle(),
  ]);
  if(flag.error || flag.data?.enabled!==true || calendar.error || calendar.data?.is_trading_day!==true || !isEodDateReady(date)) throw annotateNgxFailure(new Error('NGX source is not enabled for this date'),'admission');
    const assertEnabled=async()=>{
      const state=await db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle();
      if(state.error || state.data?.enabled!==true) throw annotateNgxFailure(new Error('NGX collection is disabled'),'admission');
    };
    await assertEnabled();
    stage='summary_download';
    const downloadedSummary=await loadDailyDocument(date,'summary');
    const summaryState=await db.from('market_daily_documents').select('status').eq('trade_date',date).eq('document','summary').maybeSingle();
    if(summaryState.error)throw new Error('Daily summary state unavailable');
    const continuation=await db.from('market_daily_continuations').select('summary_sha256').eq('trade_date',date).eq('slot',slot).maybeSingle();
    if(continuation.error) throw new Error('Daily continuation unavailable');
    const downloadSummary=async()=>{
      stage='summary_download';
      phaseBudget();
      const due=await db.rpc('market_checkpoint_daily',{p_date:date,p_slot:slot,p_token:token,p_sha:null});
      if(due.error || due.data!==true) throw annotateNgxFailure(new Error('Daily checkpoint rejected'),'persistence');
      return withNgxRequestPermit(date,slot,token,permit=>downloadNgxPdf(url,undefined,undefined,documentCacheForPermit(permit,evening?phaseDeadlineAt:undefined)),evening?phaseDeadlineAt:undefined);
    };
    let summaryBytes:Uint8Array,reusedSummary=false;
    if(downloadedSummary){
      summaryBytes=downloadedSummary.body;
      reusedSummary=true;
    } else if(continuation.data?.summary_sha256&&!['failed','awaiting_session'].includes(summaryState.data?.status??'')) {
      const cachedSummary=await db.from('market_document_cache').select('body_base64,body_sha256').eq('source_url',url).maybeSingle();
      if(cachedSummary.error || !cachedSummary.data || cachedSummary.data.body_sha256!==continuation.data.summary_sha256) throw annotateNgxFailure(new Error('Daily source evidence unavailable'),'cache');
      summaryBytes=new Uint8Array(Buffer.from(cachedSummary.data.body_base64,'base64'));
      if(createHash('sha256').update(summaryBytes).digest('hex')!==continuation.data.summary_sha256) throw annotateNgxFailure(new Error('Daily source evidence invalid'),'cache');
      reusedSummary=true;
    } else {
      summaryBytes=await downloadSummary();
    }
    const processSummary=async(summaryBytes:Uint8Array,reconfirmCached:boolean):Promise<number|OfficialImportResult|'no_session'>=>{
    const summarySha=createHash('sha256').update(summaryBytes).digest('hex');
    const reusedCheckpoint=await db.rpc('market_checkpoint_daily',{p_date:date,p_slot:slot,p_token:token,p_sha:summarySha});
    if(reusedCheckpoint.error||reusedCheckpoint.data!==true)throw annotateNgxFailure(new Error('Daily checkpoint rejected'),'persistence');
    stage='summary_pdf';
    let text:string,asOf:string;
    try {
      const summaryPages=await extractPages(summaryBytes);
      stage='summary_date';
      text=summaryText(summaryPages);
      asOf=summaryReportDate(text,date);
      if(publicationRequired&&asOf!==date)throw annotateNgxFailure(new Error('Published NGX report date mismatch'),'pdf_invalid_or_size');
    }catch(error){if(stage==='summary_date')annotateNgxFailure(error,'pdf_invalid_or_size');await markDailyDocument(date,slot,token,'summary','failed');throw error;}
    const existing=await fetchCompletePages((start,end)=>db.from('market_instruments').select('name,symbol,sector',{count:'exact'}).eq('market','NGX').order('symbol').range(start,end),{maxRows:2000});
    if (!existing) throw new Error('Existing instrument metadata unavailable');
    const loadUniverse=async (body:Uint8Array,reportDate:string)=>{
      const universe=parseOfficialShares(await extractPages(body),reportDate);
      for (const item of existing) {
        const match=universe.names.get(item.name);
        if (match?.length===1 && match[0].symbol===item.symbol) match[0].sector=item.sector;
      }
      return {...universe,reportDate};
    };
    stage='shares_cache';
    const dailyShares=await loadDailyDocument(date,'shares');
    const sharesState=await db.from('market_daily_documents').select('status').eq('trade_date',date).eq('document','shares').maybeSingle();
    if(sharesState.error)throw new Error('Daily shares state unavailable');
    // A failed current-day parse must not sneak back through the generic cache.
    const priorDate=new Date(Date.parse(`${date}T00:00:00Z`)-86400000).toISOString().slice(0,10);
    const candidate=dailyShares?{body:dailyShares.body,reportDate:date}:await observeNgxFailure('cache',()=>getRecentSharesReport(sharesState.data?.status==='failed'?priorDate:date));
    const candidateAge=candidate?(Date.parse(`${date}T00:00:00Z`)-Date.parse(`${candidate.reportDate}T00:00:00Z`))/86400000:null;
    const cached=candidate&&candidateAge!==null&&candidateAge>=0&&candidateAge<=7?candidate:null;
    let cachedUniverse=null;
    if(cached){
      try{cachedUniverse=await loadUniverse(cached.body,cached.reportDate);}
      catch(error){
        if(dailyShares){await markDailyDocument(date,slot,token,'shares','failed');throw error;}
        // An older cache that fails its independent reparse is not a verified
        // weekly universe; use the current document's existing allowance.
        cachedUniverse=null;
      }
      if(dailyShares)await markDailyDocument(date,slot,token,'shares','validated');
    }
    const fetchUniverse=async()=>{
      stage='shares_download_or_pdf';
      // Preserve the successful summary and defer the next actual source phase.
      if(evening&&!reusedSummary)throw new NgxDeferredError('Evening shares phase deferred');
      phaseBudget();
      await assertEnabled();
      const existingDownload=await loadDailyDocument(date,'shares');
      const body=existingDownload?.body??await withNgxRequestPermit(date,slot,token,permit=>downloadNgxPdf(officialSharesUrl(date),undefined,undefined,documentCacheForPermit(permit,evening?phaseDeadlineAt:undefined)),evening?phaseDeadlineAt:undefined);
      let universe;
      try{universe=await loadUniverse(body,date);}
      catch(error){await markDailyDocument(date,slot,token,'shares','failed');throw error;}
      await markDailyDocument(date,slot,token,'shares','validated');
      stage='summary_validation';
      return universe;
    };
    stage='summary_validation';
    let resolved;
    try{resolved=await resolveOfficialRecordsDetailed({text,date,asOf,cachedUniverse,fetchUniverse});}
    catch(error){
      // A missing/mismatched issuer mapping or shares request failure does not
      // establish that the already downloaded summary itself is malformed.
      const mappingFailure=error instanceof UnknownNgxInstrumentError||(error instanceof Error&&['Ambiguous NGX instrument','Incomplete or duplicate NGX report','Authoritative NGX universe is unavailable'].includes(error.message));
      if(error instanceof UnknownNgxInstrumentError)annotateNgxFailure(error,'unmapped_instrument');
      else if(error instanceof Error&&error.message==='Ambiguous NGX instrument')annotateNgxFailure(error,'ambiguous_instrument');
      if(stage==='summary_validation'&&!mappingFailure)await markDailyDocument(date,slot,token,'summary','failed');
      throw error;
    }
    const {records,mutualFundsSkipped}=resolved;
    if(asOf!==date) {
      const prior=await db.from('market_eod_prices').select('trade_date').eq('market','NGX').lte('trade_date',date).order('trade_date',{ascending:false}).limit(1).maybeSingle();
      const age=(Date.parse(`${date}T00:00:00Z`)-Date.parse(`${asOf}T00:00:00Z`))/86400000;
      if (prior.error || prior.data?.trade_date!==asOf || age<1 || age>7) throw new Error('Prior trade date unavailable or stale');
      await markDailyDocument(date,slot,token,'summary','awaiting_session');
      // A crashed worker may have downloaded an old-session response before
      // recording awaiting_session. Cached bytes cannot confirm that no new
      // close exists now. Reconfirm once through this slot's unchanged budget;
      // the freshly fetched body is processed with reconfirmation disabled.
      if(reconfirmCached)return processSummary(await downloadSummary(),false);
      return 'no_session';
    }
    await markDailyDocument(date,slot,token,'summary','validated');
    stage='price_persistence';
    const result=await db.rpc(bundle?'market_import_daily_bundle':'market_import_scheduled',{p_trade_date:date,p_slot:slot,p_token:token,p_records:records,p_source_url:url});
    if(result.error || typeof result.data!=='number') throw annotateNgxFailure(new Error('NGX import rejected'),'persistence');
    // A classification failure cannot roll back or mislabel an already successful
    // immutable price import. The owner can retry from the existing cache.
    try {await applyLatestCachedSectors();}catch{
      console.error('Official sector evidence unavailable');
      await emitAlert({kind:'job_failed',detail:'Closing prices were saved, but the sector update could not be confirmed. Retry recorded sectors from the existing cache.',dedupeKey:`sector-classification:${asOf}:${summarySha}:ngx-official-sections-v1`});
    }
    return includeMetadata ? {count:result.data,tradeDate:asOf,mutualFundsSkipped} : result.data;
    };
    return await processSummary(summaryBytes,reusedSummary);
  } catch (error) {
    // Stages are fixed internal labels. Never log document contents, headers,
    // credentials or the raw error, which may contain response data.
    let notAdmitted=false;try{notAdmitted=error instanceof Error&&error.message==='NGX request not admitted';}catch{}
    annotateNgxStage(error,stage);
    try{console.error('NGX adapter failed at stage',stage,ngxFailureDiagnostic(error));}catch{}
    if(notAdmitted) {
      const prior=await adminClient().from('market_ngx_request_history').select('id').eq('kind','daily').eq('trade_date',date).eq('slot',slot).eq('document',stage==='shares_download_or_pdf'?'shares':'summary').limit(1);
      if(prior.error || prior.data?.length) throw new Error('Daily document attempt unavailable or already consumed');
      throw new NgxDeferredError('NGX request deferred');
    }
    throw error;
  }
}
