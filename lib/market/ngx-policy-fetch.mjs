import {createHash}from'node:crypto';
import {robotsAllows,retrySeconds,USER_AGENT}from'../market-strip/source-fetch.mjs';
import {NGX_PUBLICATION_INDEX_URL} from './publication-index.mjs';
export const NGX_ROBOTS_URL='https://doclib.ngxgroup.com/robots.txt';
export const policyHash=body=>createHash('sha256').update(body).digest('hex');
export class NgxPolicyError extends Error{constructor(category,backoff=0){super(category);this.category=category;this.backoff=backoff;}}
export class NgxPolicyDeferred extends Error{}
const header=(v,max)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\r\n]/.test(v)?v:null;
export function policyText(body,notPublished){
 if(!(body instanceof Uint8Array)||body.length>300000||typeof notPublished!=='boolean')throw new NgxPolicyError('invalid_document');
 if(notPublished){if(body.length)throw new NgxPolicyError('invalid_document');return '';}
 let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(body);}catch{throw new NgxPolicyError('invalid_document');}
 if(text.includes('\0')||/^\s*</.test(text))throw new NgxPolicyError('invalid_document');
 let agent=false,agents=[],delays=[],directives=false;const groups=[];const flush=()=>{if(agents.length)groups.push({agents,delays});agents=[];delays=[];directives=false;};
 for(const raw of text.split(/\r?\n/)){const line=raw.replace(/#.*$/,'').trim();if(!line)continue;const m=/^([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(line);if(!m)throw new NgxPolicyError('invalid_document');const key=m[1].toLowerCase(),value=m[2];if(key==='user-agent'){if(!value)throw new NgxPolicyError('invalid_document');if(directives)flush();agents.push(value.toLowerCase());agent=true;}else if(key==='allow'||key==='disallow'){if(!agent||(value&&!value.startsWith('/')))throw new NgxPolicyError('invalid_document');directives=true;}else if(key==='crawl-delay'){if(!agent||!/^\d+(?:\.\d+)?$/.test(value))throw new NgxPolicyError('invalid_document');directives=true;delays.push(Number(value));}}
 flush();const scores=groups.map(g=>Math.max(-1,...g.agents.filter(a=>a!=='*'&&'ngxwall-research'.includes(a)).map(a=>a.length))),specificity=Math.max(-1,...scores),applicable=specificity>=0?groups.filter((g,i)=>scores[i]===specificity):groups.filter(g=>g.agents.includes('*'));
 // A publisher delay beyond the reviewed shared clock is unsupported policy,
 // never silently ignored. No data request is admitted until addressed.
 if(applicable.some(g=>g.delays.some(delay=>!Number.isFinite(delay)||delay>10)))throw new NgxPolicyError('invalid_document');
 return text;
}
export function verifiedPolicyCache(entry){
 if(!entry||typeof entry.body_base64!=='string'||entry.body_base64.length>400000||!/^[A-Za-z0-9+/]*={0,2}$/.test(entry.body_base64)||typeof entry.not_published!=='boolean')throw new NgxPolicyError('invalid_document');
 const body=new Uint8Array(Buffer.from(entry.body_base64,'base64'));if(body.length>300000||policyHash(body)!==entry.body_sha256)throw new NgxPolicyError('invalid_document');
 return{body,text:policyText(body,entry.not_published),sha:entry.body_sha256,notPublished:entry.not_published,etag:header(entry.etag,512),lastModified:header(entry.last_modified,128)};
}
export function ngxPolicyAllows(entry,url){
 if(typeof url!=='string'||(url!==NGX_PUBLICATION_INDEX_URL&&!/^https:\/\/doclib[.]ngxgroup[.]com\/DownloadsContent\/(?:DAILY%20SUMMARY%20FOR|SHARES%20OUTSTANDING%20FOR|COVERPAGE%20FOR)%20\d{2}-\d{2}-\d{4}[.]pdf$/.test(url)))throw new NgxPolicyError('invalid_document');
 const cache=verifiedPolicyCache(entry);return cache.notPublished||robotsAllows(cache.text,url,{maxCrawlDelay:10});
}
/** The only metadata URL is fixed. The caller's admission RPC invokes the
 * SAME global NGX final CAS; fetch starts immediately after that grant. */
export async function fetchNgxPolicy({cached=null,admit,fetcher=fetch}={}){
 const prior=cached?verifiedPolicyCache(cached):null;
 const headers={'User-Agent':USER_AGENT,Accept:'text/plain'};
 if(prior?.etag)headers['If-None-Match']=prior.etag;else if(prior?.lastModified)headers['If-Modified-Since']=prior.lastModified;
 const options={headers,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)};
 if(typeof admit!=='function'||!await admit())throw new NgxPolicyDeferred('Policy request not admitted');
 let response;try{response=await fetcher(NGX_ROBOTS_URL,options);}catch{throw new NgxPolicyError('fetch_failed');}
 if(response.status===304){if(!prior||(!prior.etag&&!prior.lastModified))throw new NgxPolicyError('invalid_document');return{body:prior.body,sha:prior.sha,etag:prior.etag,lastModified:prior.lastModified,notPublished:prior.notPublished};}
 if(response.status===404){if(response.body)await response.body.cancel();const body=new Uint8Array();return{body,sha:policyHash(body),etag:null,lastModified:null,notPublished:true};}
 if(!response.ok||!response.body){if(response.body)await response.body.cancel();if([401,403].includes(response.status))throw new NgxPolicyError('source_denied');if(response.status===429)throw new NgxPolicyError('throttled',retrySeconds(response.headers.get('retry-after')));throw new NgxPolicyError('fetch_failed');}
 const length=Number(response.headers.get('content-length')??0);if(!Number.isFinite(length)||length>300000){await response.body.cancel();throw new NgxPolicyError('invalid_document');}
 const reader=response.body.getReader(),chunks=[];let total=0;
 try{while(true){const{done,value}=await reader.read();if(done)break;total+=value.length;if(total>300000)throw new NgxPolicyError('invalid_document');chunks.push(value);}}catch(error){await reader.cancel().catch(()=>{});throw error instanceof NgxPolicyError?error:new NgxPolicyError('fetch_failed');}finally{reader.releaseLock();}
 const body=new Uint8Array(total);let at=0;for(const chunk of chunks){body.set(chunk,at);at+=chunk.length;}policyText(body,false);
 return{body,sha:policyHash(body),etag:header(response.headers.get('etag'),512),lastModified:header(response.headers.get('last-modified'),128),notPublished:false};
}
