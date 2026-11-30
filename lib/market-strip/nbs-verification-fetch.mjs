import {USER_AGENT,hash,SourceError}from'./source-fetch.mjs';
export const NBS_VERIFICATION_URLS=Object.freeze({robots:'https://microdata.nigerianstat.gov.ng/robots.txt',catalog:'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials'});
export function verificationUrl(role,url){return role==='release'?/^https:\/\/microdata[.]nigerianstat[.]gov[.]ng\/index[.]php\/catalog\/154\/download\/[0-9]{1,8}$/.test(url):Object.hasOwn(NBS_VERIFICATION_URLS,role)&&url===NBS_VERIFICATION_URLS[role];}
const safe=(s,n)=>typeof s==='string'&&s.length<=n&&!/[\r\n]/.test(s)?s:null;
/** Transport only. Complete bounded responses must be durably stored before
 * any status, robots, catalog, ZIP, PDF or workbook interpretation. */
export async function fetchVerificationDocument(role,url,{admit,deadlineAt,fetcher=fetch}={}){
 if(!verificationUrl(role,url)||typeof admit!=='function'||!Number.isFinite(deadlineAt))throw new SourceError('fetch_failed');
 const remaining=Math.min(30000,deadlineAt-Date.now());if(remaining<500)throw new SourceError('fetch_failed');
 const max=role==='robots'?300000:role==='catalog'?2000000:16000000;
 const options={headers:{'User-Agent':USER_AGENT,Accept:role==='robots'?'text/plain':role==='catalog'?'text/html':'application/zip,application/octet-stream'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(remaining)};
 if(!await admit(url))throw new SourceError('fetch_failed');
 try{
 const response=await fetcher(url,options);
 const length=Number(response.headers.get('content-length')??0);
 if(!Number.isFinite(length)||length<0||length>max){await response.body?.cancel().catch(()=>{});throw new SourceError('invalid_document');}
 const chunks=[];let size=0;
 if(response.body){const reader=response.body.getReader();try{while(true){const{done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw new SourceError('invalid_document');chunks.push(value);}}catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}}
 const body=new Uint8Array(size);let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.length;}
 if(Date.now()>=deadlineAt)throw new SourceError('fetch_failed');
 return{url,body,sha:hash(body),status:response.status,contentType:safe(response.headers.get('content-type'),256),etag:safe(response.headers.get('etag'),512),lastModified:safe(response.headers.get('last-modified'),128),retryAfter:safe(response.headers.get('retry-after'),128)};
 }catch(error){
  // Native network, abort and incomplete-stream failures are transport failures.
  // Keep deliberate bounds/validation categories; never retain native details.
  if(error instanceof SourceError)throw error;
  throw new SourceError('fetch_failed');
 }
}
