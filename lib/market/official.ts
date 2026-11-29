import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { officialSummaryUrl, officialSharesUrl, parseOfficialSummary } from './official-parser.mjs';
import { isEodDateReady } from './validation.mjs';

import { downloadNgxPdf } from './download.mjs';
import { parseOfficialShares, type SharesItem } from './official-shares-parser.mjs';
import { fetchCompletePages } from './pagination.mjs';
import { emitAlert } from '@/lib/alerts';

async function extractPages(bytes:Uint8Array):Promise<SharesItem[][]> {
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:bytes,disableFontFace:true,useSystemFonts:false,stopAtErrors:true});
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
export async function importOfficialEod(date:string):Promise<number> {
  const url=officialSummaryUrl(date), db=adminClient();
  try {
  const [flag,calendar]=await Promise.all([
    db.from('market_feature_flags').select('enabled').eq('name','source_rights_verified').maybeSingle(),
    db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle(),
  ]);
  if(flag.error || flag.data?.enabled!==true || calendar.error || calendar.data?.is_trading_day!==true || !isEodDateReady(date)) throw new Error('NGX source is not enabled for this date');
    const [summaryBytes,sharesBytes]=await Promise.all([downloadNgxPdf(url),downloadNgxPdf(officialSharesUrl(date))]);
    const [summaryPages,sharesPages]=await Promise.all([extractPages(summaryBytes),extractPages(sharesBytes)]);
    const universe=parseOfficialShares(sharesPages,date);
    const existing=await fetchCompletePages((start,end)=>db.from('market_instruments').select('name,symbol,sector',{count:'exact'}).eq('market','NGX').order('symbol').range(start,end),{maxRows:2000});
    if (!existing) throw new Error('Existing instrument metadata unavailable');
    for (const item of existing) {
      const match=universe.names.get(item.name);
      if (match?.length===1 && match[0].symbol===item.symbol) match[0].sector=item.sector;
    }
    const records=parseOfficialSummary(summaryText(summaryPages),date,universe.names,universe.symbols);
    const result=await db.rpc('import_market_csv',{p_records:records,p_source_url:url});
    if(result.error || typeof result.data!=='number') throw new Error('NGX import rejected');
       return result.data;
  } catch(error) {
    // The only public-facing detail is failed/succeeded. Do not store body or
    // user data; avoid leaking keys, URLs with credentials, or request headers.
    const recorded=await db.from('market_import_runs').insert({market:'NGX',status:'failed',source_url:url});
    if (recorded.error) console.error('Failed to record NGX import failure');
    await emitAlert({kind:'price_import_failed',detail:'The latest NGX price import failed.'});
    throw error;
  }
}
