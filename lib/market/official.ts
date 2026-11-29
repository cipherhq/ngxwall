import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { officialSummaryUrl, parseOfficialSummary } from './official-parser.mjs';
import { isEodDateReady } from './validation.mjs';

import { downloadNgxPdf } from './download.mjs';

async function extractText(bytes:Uint8Array):Promise<string> {
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:bytes,disableFontFace:true,useSystemFonts:false,stopAtErrors:true});
  const pdf=await task.promise;
  try {
    if(pdf.numPages<1 || pdf.numPages>60) throw new Error('Invalid NGX page count');
    const pages:string[]=[];
    for(let n=1;n<=pdf.numPages;n++) {
      const page=await pdf.getPage(n); const content=await page.getTextContent();
      const lines=new Map<number,Array<{x:number;text:string}>>();
      for(const item of content.items) {
        if (!('str' in item) || !('transform' in item)) continue;
        const y=Math.round(item.transform[5]*2)/2, x=item.transform[4];
        const line=lines.get(y) || []; line.push({x,text:item.str}); lines.set(y,line);
      }
      pages.push([...lines.entries()].sort((a,b)=>b[0]-a[0]).map(([,items])=>items.sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ').replace(/\s+/g,' ').trim()).join('\n'));
      page.cleanup();
    }
    return pages.join('\n');
  } finally { await task.destroy(); }
}
/** No same-day authoritative complete symbol universe has been identified.
 * Keep automated imports disabled until a verified source is integrated. */
async function authoritativeUniverse():Promise<Set<string>|null> {
  return null;
}
/** Private entry point for a trusted scheduler. Never called from public paths.
 * Requires a verified calendar date and enabled source-rights gate. */
export async function importOfficialEod(date:string):Promise<number> {
  const url=officialSummaryUrl(date), db=adminClient();
  try {
  const [flag,calendar,instruments]=await Promise.all([
    db.from('market_feature_flags').select('enabled').eq('name','source_rights_verified').maybeSingle(),
    db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle(),
    db.from('market_instruments').select('name,symbol,sector').eq('market','NGX').limit(2000),
  ]);
  if(flag.error || flag.data?.enabled!==true || calendar.error || calendar.data?.is_trading_day!==true || instruments.error || !isEodDateReady(date)) throw new Error('NGX source is not enabled for this date');
  const names=new Map<string,Array<{symbol:string;sector:string|null}>>();
  for(const item of instruments.data || []) names.set(item.name,[...(names.get(item.name)||[]),{symbol:item.symbol,sector:item.sector}]);
    const universe=await authoritativeUniverse();
    if (!universe) throw new Error('Authoritative NGX universe unavailable');
    const records=parseOfficialSummary(await extractText(await downloadNgxPdf(url)),date,names,universe);
    const result=await db.rpc('import_market_csv',{p_records:records,p_source_url:url});
    if(result.error || typeof result.data!=='number') throw new Error('NGX import rejected');
       return result.data;
  } catch(error) {
    // The only public-facing detail is failed/succeeded. Do not store body or
    // user data; avoid leaking keys, URLs with credentials, or request headers.
    const recorded=await db.from('market_import_runs').insert({market:'NGX',status:'failed',source_url:url});
    if (recorded.error) console.error('Failed to record NGX import failure');
    throw error;
  }
}
