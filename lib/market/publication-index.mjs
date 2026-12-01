import {createHash} from 'node:crypto';
import {officialSummaryUrl} from './official-parser.mjs';
import {USER_AGENT,retrySeconds} from '../market-strip/source-fetch.mjs';

// Literal discovery endpoint from NGX's official data-library page. Never use
// URLs or pagination links supplied by a document-index response.
export const NGX_PUBLICATION_INDEX_URL="https://doclib.ngxgroup.com/_api/Web/Lists/GetByTitle('DownloadsContent')/items?$select=Title,EncodedAbsUrl,Expiry_Date&$filter=FolderName/Id%20eq%201%20&$orderby=Created%20desc";
export const MAX_INDEX_BYTES=512*1024;
export class PublicationIndexError extends Error {
 constructor(category,status=null,backoff=0){super('NGX publication check unavailable');this.category=category;this.httpStatus=status;if(category==='source_denied')this.code='ngx_source_denied';if(category==='throttled'){this.code='ngx_source_throttled';this.retryAfterSeconds=backoff;}}
}
const invalid=()=>new PublicationIndexError('invalid_listing');
// Cleanup must never hide a known source status or wait on an uncooperative body.
function cancelBody(body){try{Promise.resolve(body?.cancel()).catch(()=>{});}catch{}}
const header=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\r\n]/.test(v)?v:null;
export function publicationListing(body,date){
 const expected=officialSummaryUrl(date),title=`DAILY SUMMARY FOR ${date.slice(8)}-${date.slice(5,7)}-${date.slice(0,4)}`;
 if(!(body instanceof Uint8Array)||body.length<2||body.length>MAX_INDEX_BYTES)throw invalid();
 let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));}catch{throw invalid();}
 if(!data||typeof data!=='object'||Array.isArray(data)||!data.d||typeof data.d!=='object'||Array.isArray(data.d)||!Array.isArray(data.d.results)||data.d.results.length>100)throw invalid();
 let count=0;
 for(const row of data.d.results){
  if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.Title!=='string'||row.Title.length<1||row.Title.length>250||typeof row.EncodedAbsUrl!=='string'||row.EncodedAbsUrl.length<1||row.EncodedAbsUrl.length>2000||!(row.Expiry_Date===null||typeof row.Expiry_Date==='string'&&row.Expiry_Date.length<=100))throw invalid();
  if(row.Title===title||row.EncodedAbsUrl===expected){if(row.Title!==title||row.EncodedAbsUrl!==expected||++count>1)throw invalid();}
 }
 return {published:count===1,rows:data.d.results.length};
}
export function verifiedPublicationCache(entry,date){
 if(!entry||typeof entry.body_base64!=='string'||entry.body_base64.length>700000||!/^[A-Za-z0-9+/]*={0,2}$/.test(entry.body_base64)||typeof entry.body_sha256!=='string')throw invalid();
 const body=new Uint8Array(Buffer.from(entry.body_base64,'base64'));
 if(createHash('sha256').update(body).digest('hex')!==entry.body_sha256)throw invalid();
 publicationListing(body,date);
 return {body,etag:header(entry.etag,512),lastModified:header(entry.last_modified,128)};
}
/** The admission callback performs the final shared CAS; fetch immediately
 * follows it. One actual conditional/failure/success consumes one check. */
export async function fetchPublicationIndex({date,cached=null,admit,fetcher=fetch}){
 const prior=cached?verifiedPublicationCache(cached,date):null;
 const headers={'User-Agent':USER_AGENT,Accept:'application/json;odata=verbose'};
 if(prior?.etag)headers['If-None-Match']=prior.etag;else if(prior?.lastModified)headers['If-Modified-Since']=prior.lastModified;
 const options={headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)};
 if(typeof admit!=='function'||!await admit())throw new PublicationIndexError('admission');
 let response;try{response=await fetcher(NGX_PUBLICATION_INDEX_URL,options);}catch{throw new PublicationIndexError('transport');}
 if(response.status===304){
  if(!prior||(!prior.etag&&!prior.lastModified))throw invalid();
  return {...publicationListing(prior.body,date),body:prior.body,etag:prior.etag,lastModified:prior.lastModified,revalidated:true,httpStatus:304};
 }
 if(response.status!==200||!response.body){
  cancelBody(response.body);
  if([401,403].includes(response.status))throw new PublicationIndexError('source_denied',response.status);
  if(response.status===429)throw new PublicationIndexError('throttled',429,retrySeconds(response.headers.get('retry-after')));
  throw new PublicationIndexError('source_http',Number.isInteger(response.status)&&response.status>=100&&response.status<=599?response.status:null);
 }
 const size=Number(response.headers.get('content-length')||0);
 if(!Number.isFinite(size)||size>MAX_INDEX_BYTES||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')||'')){cancelBody(response.body);throw invalid();}
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_INDEX_BYTES)throw invalid();chunks.push(value);}}
 catch(error){cancelBody(reader);throw error instanceof PublicationIndexError?error:new PublicationIndexError('transport');}finally{reader.releaseLock();}
 const body=new Uint8Array(total);let at=0;for(const chunk of chunks){body.set(chunk,at);at+=chunk.length;}
 return {...publicationListing(body,date),body,etag:header(response.headers.get('etag'),512),lastModified:header(response.headers.get('last-modified'),128),revalidated:false,httpStatus:200};
}
