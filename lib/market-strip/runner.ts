import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {fetchSource,SOURCES,SourceError,robotsAllows,hash,type SourceId,type CacheEntry,type SourceDocument} from './source-fetch.mjs';
import {parseCbnNfem,parseCbnNtb,parseEiaBrent,discoverNbsRelease,readNbsZipDocuments,parseNbsWorkbook} from './parsers.mjs';
import {extractOfficialPages,officialSummaryText} from '@/lib/market/official-document';
import {watDate} from '@/lib/market/validation.mjs';
const SOURCE_IDS:SourceId[]=['nfem','ntb','nbs','eia'];
/** Individual claims fail independently and cannot spend another claim today.
 * Callers supply the ORIGINAL request-entry deadline, never a renewed one. */
async function runSource(source:SourceId,deadlineAt:number,actor?:string){
 const db=adminClient(),claim=await db.rpc('strip_claim',{p_source:source,p_actor:actor??null});
 if(claim.error)throw Error('Strip claim unavailable');
 if(typeof claim.data!=='string')return 'skipped';
 const token=claim.data,documents:SourceDocument[]=[];
 try{
  const cache=await db.from('strip_cache').select('source_url,body_base64,body_sha256,etag,last_modified').eq('source_id',source).limit(8);
  if(cache.error)throw new SourceError('fetch_failed');
  const cached=(url:string)=>cache.data.find(c=>c.source_url===url)as CacheEntry|undefined;
  const get=async(url:string,robots=false)=>{const doc=await fetchSource(source,url,{cache:cached(url),deadlineAt,robots,admit:async url=>{const admitted=await db.rpc('strip_admit',{p_source:source,p_token:token,p_url:url});return !admitted.error&&admitted.data===true;}});documents.push(doc);return doc;};
  const policy=await get(SOURCES[source].robots,true);
  const policyText=new TextDecoder('utf-8',{fatal:true}).decode(policy.body);
  const allows=(url:string)=>policy.notPublished||robotsAllows(policyText,url);
  if(!allows(SOURCES[source].url))throw new SourceError('source_denied');
  const doc=await get(SOURCES[source].url),today=watDate();let records,bodyHash=doc.sha;
  if(source==='nfem')records=parseCbnNfem(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(doc.body)),today);
  else if(source==='ntb')records=parseCbnNtb(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(doc.body)),today);
  else if(source==='eia')records=parseEiaBrent(new TextDecoder('utf-8',{fatal:true}).decode(doc.body),today);
  else{
   const release=discoverNbsRelease(new TextDecoder('utf-8',{fatal:true}).decode(doc.body),today);
   if(!allows(release.sourceUrl))throw new SourceError('source_denied');
   const previous=cached(release.sourceUrl);let zip:Uint8Array;
   // A catalog check discovers the official current release. Unchanged known
   // release bytes are revalidated locally; no duplicate ZIP download occurs.
   if(previous){zip=new Uint8Array(Buffer.from(previous.body_base64,'base64'));if(zip.length>16_000_000||hash(zip)!==previous.body_sha256)throw new SourceError('invalid_document');bodyHash=previous.body_sha256;}
   else{const downloaded=await get(release.sourceUrl);zip=downloaded.body;bodyHash=downloaded.sha;}
   const documents=readNbsZipDocuments(zip);
   const pdfText=officialSummaryText(await extractOfficialPages(documents.pdf));
   records=parseNbsWorkbook(documents.xlsx,release,pdfText,today);
  }
  if(Date.now()>=deadlineAt)throw new SourceError('fetch_failed');
  const saved=await db.rpc('strip_finish',{p_source:source,p_token:token,p_records:records,p_sha:bodyHash,p_cache:documents.map(d=>({url:d.url,body:Buffer.from(d.body).toString('base64'),sha:d.sha,etag:d.etag,lastModified:d.lastModified})),p_policy:{status:policy.notPublished?'not_published':'allowed',url:SOURCES[source].robots,sha256:policy.sha,terms:source==='eia'?'EIA attributed product reuse; third-party exceptions apply.':'Public official source; explicit open reuse license not established. Private use only.'}});
  if(saved.error||saved.data!==true)throw new SourceError('invalid_document');
  return 'success';
 }catch(error){
  const category=error instanceof SourceError?error.category:error instanceof SyntaxError?'invalid_document':'invalid_document';
  const failed=await db.rpc('strip_fail',{p_source:source,p_token:token,p_category:category,p_backoff:error instanceof SourceError?error.backoff:0});
  if(failed.error||failed.data!==true)console.error('Official strip failure fence unavailable',source);
  return 'failed';
 }
}
export async function runDailyStrip(deadlineAt:number,actor?:string){
 const now=new Date(),parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
 const minutes=Number(parts.find(p=>p.type==='hour')?.value)*60+Number(parts.find(p=>p.type==='minute')?.value);
 if(!actor&&(minutes<18*60+15||minutes>=19*60+15))return [];
 const bounded=Math.min(deadlineAt,Date.now()+45000);
 return Promise.all(SOURCE_IDS.map(async source=>{try{return{source,status:await runSource(source,bounded,actor)};}catch{console.error('Official strip job unavailable',source);return{source,status:'unavailable'};}}));
}
