import 'server-only';
import { join } from 'node:path';
import type { SharesItem } from './official-shares-parser.mjs';

/** Bounded offline extraction shared by the historical adapter. */
export async function extractOfficialPages(bytes:Uint8Array):Promise<SharesItem[][]> {
  if (!(bytes instanceof Uint8Array) || bytes.length<5 || bytes.length>15_000_000) throw new Error('Invalid NGX document');
  const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task=getDocument({data:new Uint8Array(bytes),disableFontFace:true,useSystemFonts:false,stopAtErrors:true,standardFontDataUrl:join(process.cwd(),'node_modules/pdfjs-dist/standard_fonts/')});
  try {
    const pdf=await task.promise;
    if(pdf.numPages<1 || pdf.numPages>60) throw new Error('Invalid NGX page count');
    const pages:SharesItem[][]=[];
    for(let n=1;n<=pdf.numPages;n++) {
      const page=await pdf.getPage(n), content=await page.getTextContent();
      const items:SharesItem[]=[];
      for(const item of content.items) if('str' in item && 'transform' in item && item.str.trim()) items.push({x:item.transform[4],y:item.transform[5],text:item.str.trim()});
      pages.push(items); page.cleanup();
    }
    return pages;
  } finally { await task.destroy(); }
}

export function officialSummaryText(pages:SharesItem[][]):string {
  return pages.map(items=>{
    const lines=new Map<number,Array<{x:number;text:string}>>();
    for(const item of items) {const y=Math.round(item.y*2)/2,row=lines.get(y)||[];row.push(item);lines.set(y,row);}
    return [...lines.entries()].sort((a,b)=>b[0]-a[0]).map(([,row])=>row.sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ').replace(/\s+/g,' ').trim()).join('\n');
  }).join('\n');
}
