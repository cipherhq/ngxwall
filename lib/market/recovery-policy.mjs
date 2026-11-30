import {createHash}from'node:crypto';
import {officialSummaryUrl,officialSharesUrl,summaryReportDate}from'./official-parser.mjs';
export const RECOVERY_VERSION='data-readiness-three-gaps-v1';
export const RECOVERY_DOCUMENTS=Object.freeze([
 {date:'2026-10-30',kind:'shares'},
 {date:'2026-11-05',kind:'summary'},{date:'2026-11-05',kind:'shares'},
 {date:'2026-11-09',kind:'summary'},{date:'2026-11-09',kind:'shares'},
].map(x=>Object.freeze({...x,url:x.kind==='summary'?officialSummaryUrl(x.date):officialSharesUrl(x.date),maximumAttempts:3})));
export function recoveryDocumentUrl(date,kind){
 const document=RECOVERY_DOCUMENTS.find(x=>x.date===date&&x.kind===kind);
 if(!document)throw Error('Recovery target is not authorized');
 return document.url;
}
export function validateRecoverySummary(body,text,pageCount,date){
 if(summaryReportDate(text,date)!==date)throw Error('invalid_document');
 if(date==='2026-10-30'&&(!(body instanceof Uint8Array)||body.length!==77209||createHash('sha256').update(body).digest('hex')!=='1014221e9edd35527d1cdf804aaa081b14adad2b1e0d5b595a457f50c8ed680c'||pageCount!==27||!text.includes('Printed 30/10/2026 16:16:56')))throw Error('cached_summary_invalid');
 return text;
}
/** Calls fetch immediately after the downloader's durable CAS. No redirect or
 * alternate request; non-PDF 200 responses cannot populate the trusted cache. */
export async function recoveryPdfFetch(url,options,fetcher=fetch){
 if(!RECOVERY_DOCUMENTS.some(x=>x.url===url))throw Error('Recovery target is not authorized');
 const response=await fetcher(url,options);
 if(response.status===200&&!/^application\/pdf(?:;|$)/i.test(response.headers.get('content-type')||'')){
  if(response.body)await response.body.cancel();
  throw Error('invalid_document');
 }
 return response;
}
