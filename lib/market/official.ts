import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { officialSummaryUrl, officialSharesUrl, summaryReportDate } from './official-parser.mjs';
import { isEodDateReady } from './validation.mjs';

import { downloadNgxPdf } from './download.mjs';
import { parseOfficialShares, type SharesItem } from './official-shares-parser.mjs';
import { fetchCompletePages } from './pagination.mjs';
import { documentCacheForPermit, getRecentSharesReport } from '@/lib/market/document-cache';
import { withNgxRequestPermit } from '@/lib/market/request-permit';
import { resolveOfficialRecordsDetailed } from './official-universe.mjs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

export class NgxDeferredError extends Error { readonly code='ngx_deferred'; }

async function extractPages(bytes:Uint8Array):Promise<SharesItem[][]> {
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Next may compile require.resolve to a numeric module id. Resolve the
  // explicitly traced runtime font assets from the deployed project root.
  const packageRoot=join(process.cwd(),'node_modules/pdfjs-dist');
  const task=getDocument({data:bytes,disableFontFace:true,useSystemFonts:false,stopAtErrors:true,standardFontDataUrl:join(packageRoot,'standard_fonts/')});
  const pdf=await task.promise;
  try {
    if(pdf.numPages<1 || pdf.numPages>60) throw new Error('Invalid NGX page count');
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
export function importOfficialEod(date:string,slot:string,token:string,includeMetadata:false,bundle:true):Promise<number | 'no_session'>;
export function importOfficialEod(date:string,slot:string,token:string,includeMetadata:true):Promise<OfficialImportResult | 'no_session'>;
export async function importOfficialEod(date:string,slot:string,token:string,includeMetadata=false,bundle=false):Promise<number | OfficialImportResult | 'no_session'> {
  let stage='preconditions';
  try {
  const url=officialSummaryUrl(date), db=adminClient();
  const [flag,calendar]=await Promise.all([
    db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle(),
    db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle(),
  ]);
  if(flag.error || flag.data?.enabled!==true || calendar.error || calendar.data?.is_trading_day!==true || !isEodDateReady(date)) throw new Error('NGX source is not enabled for this date');
    const assertEnabled=async()=>{
      const state=await db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle();
      if(state.error || state.data?.enabled!==true) throw new Error('NGX collection is disabled');
    };
    await assertEnabled();
    stage='summary_download';
    const continuation=await db.from('market_daily_continuations').select('summary_sha256').eq('trade_date',date).eq('slot',slot).maybeSingle();
    if(continuation.error) throw new Error('Daily continuation unavailable');
    let summaryBytes:Uint8Array;
    if(continuation.data?.summary_sha256) {
      const cachedSummary=await db.from('market_document_cache').select('body_base64,body_sha256').eq('source_url',url).maybeSingle();
      if(cachedSummary.error || !cachedSummary.data || cachedSummary.data.body_sha256!==continuation.data.summary_sha256) throw new Error('Daily source evidence unavailable');
      summaryBytes=new Uint8Array(Buffer.from(cachedSummary.data.body_base64,'base64'));
      if(createHash('sha256').update(summaryBytes).digest('hex')!==continuation.data.summary_sha256) throw new Error('Daily source evidence invalid');
    } else {
      const due=await db.rpc('market_checkpoint_daily',{p_date:date,p_slot:slot,p_token:token,p_sha:null});
      if(due.error || due.data!==true) throw new Error('Daily checkpoint rejected');
      summaryBytes=await withNgxRequestPermit(date,slot,token,permit=>downloadNgxPdf(url,undefined,undefined,documentCacheForPermit(permit)));
      const checkpoint=await db.rpc('market_checkpoint_daily',{p_date:date,p_slot:slot,p_token:token,p_sha:createHash('sha256').update(summaryBytes).digest('hex')});
      if(checkpoint.error || checkpoint.data!==true) throw new Error('Daily checkpoint rejected');
    }
    stage='summary_pdf';
    const summaryPages=await extractPages(summaryBytes);
    stage='summary_date';
    const text=summaryText(summaryPages);
    const asOf=summaryReportDate(text,date);
    const existing=await fetchCompletePages((start,end)=>db.from('market_instruments').select('name,symbol,sector',{count:'exact'}).eq('market','NGX').order('symbol').range(start,end),{maxRows:2000});
    if (!existing) throw new Error('Existing instrument metadata unavailable');
    const loadUniverse=async (body:Uint8Array,reportDate:string)=>{
      const universe=parseOfficialShares(await extractPages(body),reportDate);
      for (const item of existing) {
        const match=universe.names.get(item.name);
        if (match?.length===1 && match[0].symbol===item.symbol) match[0].sector=item.sector;
      }
      return universe;
    };
    stage='shares_cache';
    const cached=await getRecentSharesReport(date);
    const cachedUniverse=cached ? await loadUniverse(cached.body,cached.reportDate) : null;
    const fetchUniverse=async()=>{
      await assertEnabled();
      stage='shares_download_or_pdf';
      return loadUniverse(await withNgxRequestPermit(date,slot,token,permit=>downloadNgxPdf(officialSharesUrl(date),undefined,undefined,documentCacheForPermit(permit))),date);
    };
    stage='summary_validation';
    const {records,mutualFundsSkipped}=await resolveOfficialRecordsDetailed({text,date,asOf,cachedUniverse,fetchUniverse});
    if(asOf!==date) {
      const prior=await db.from('market_eod_prices').select('trade_date').eq('market','NGX').lte('trade_date',date).order('trade_date',{ascending:false}).limit(1).maybeSingle();
      const age=(Date.parse(`${date}T00:00:00Z`)-Date.parse(`${asOf}T00:00:00Z`))/86400000;
      if (prior.error || prior.data?.trade_date!==asOf || age<1 || age>7) throw new Error('Prior trade date unavailable or stale');
      return 'no_session';
    }
    stage='price_persistence';
    const result=await db.rpc(bundle?'market_import_daily_bundle':'market_import_scheduled',{p_trade_date:date,p_slot:slot,p_token:token,p_records:records,p_source_url:url});
    if(result.error || typeof result.data!=='number') throw new Error('NGX import rejected');
    return includeMetadata ? {count:result.data,tradeDate:asOf,mutualFundsSkipped} : result.data;
  } catch (error) {
    // Stages are fixed internal labels. Never log document contents, headers,
    // credentials or the raw error, which may contain response data.
    if(error instanceof Error && error.message==='NGX request not admitted') {
      const prior=await adminClient().from('market_ngx_request_history').select('id').eq('kind','daily').eq('trade_date',date).eq('slot',slot).eq('document',stage==='shares_download_or_pdf'?'shares':'summary').limit(1);
      if(prior.error || prior.data?.length) throw new Error('Daily document attempt unavailable or already consumed');
      throw new NgxDeferredError('NGX request deferred');
    }
    console.error('NGX adapter failed at stage',stage);
    throw error;
  }
}
