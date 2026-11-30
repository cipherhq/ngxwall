import {createHash} from 'node:crypto';
export const USER_AGENT='ngxwall-research/1.0 (+https://ngxwall.vercel.app; info@cipherhq.com)';
export const SOURCES=Object.freeze({
 nfem:{publisher:'CBN',url:'https://www.cbn.gov.ng/api/GetAllNFEM_Rates',robots:'https://www.cbn.gov.ng/robots.txt',maxBytes:2_000_000},
 ntb:{publisher:'CBN',url:'https://www.cbn.gov.ng/api/GetAllSecuritiesNTB',robots:'https://www.cbn.gov.ng/robots.txt',maxBytes:4_000_000},
 nbs:{publisher:'NBS',url:'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials',robots:'https://microdata.nigerianstat.gov.ng/robots.txt',maxBytes:2_000_000},
 eia:{publisher:'EIA',url:'https://www.eia.gov/dnav/pet/hist/RBRTEd.htm',robots:'https://www.eia.gov/robots.txt',maxBytes:3_000_000},
});
export function validSourceUrl(source,url){const s=SOURCES[source];return Boolean(s&&(url===s.url||url===s.robots||(source==='nbs'&&/^https:\/\/microdata[.]nigerianstat[.]gov[.]ng\/index[.]php\/catalog\/154\/download\/[0-9]{1,8}$/.test(url))));}
export class SourceError extends Error{constructor(category,backoff=0){super(category);this.category=category;this.backoff=backoff;}}
const safeHeader=(s,n)=>typeof s==='string'&&s.length<=n&&!/[\r\n]/.test(s)?s:null;
export const hash=body=>createHash('sha256').update(body).digest('hex');
export function retrySeconds(raw,now=Date.now()){if(!raw)return 60;const n=/^\d+$/.test(raw)?Number(raw):Math.ceil((Date.parse(raw)-now)/1000);return Number.isSafeInteger(n)&&n<=604800?Math.max(1,n):604800;}
/** Exact source-only retrieval. Admission occurs immediately before fetch;
 * cache bytes are hash checked even when the source responds 304. */
export async function fetchSource(source,url,{cache=null,admit,fetcher=fetch,deadlineAt=Date.now()+45000,robots=false}={}){
 if(!validSourceUrl(source,url)||typeof admit!=='function')throw new SourceError('fetch_failed');
 const max=robots?300_000:source==='nbs'&&url!==SOURCES.nbs.url?16_000_000:SOURCES[source].maxBytes;
 let prior=null;
 if(cache){try{const body=new Uint8Array(Buffer.from(cache.body_base64,'base64'));if(body.length>max||hash(body)!==cache.body_sha256)throw Error();prior={body,etag:safeHeader(cache.etag,512),lastModified:safeHeader(cache.last_modified,128)};}catch{throw new SourceError('invalid_document');}}
 const headers={'User-Agent':USER_AGENT,Accept:robots?'text/plain':'application/json,text/html,application/zip,application/octet-stream'};
 if(prior?.etag)headers['If-None-Match']=prior.etag;else if(prior?.lastModified)headers['If-Modified-Since']=prior.lastModified;
 const remaining=Math.min(12000,deadlineAt-Date.now());if(remaining<500)throw new SourceError('fetch_failed');
 const options={headers,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(remaining)};
 if(!await admit(url))throw new SourceError('fetch_failed');
 const response=await fetcher(url,options);
 if(response.status===304){if(!prior||(!prior.etag&&!prior.lastModified))throw new SourceError('invalid_document');return{url,body:prior.body,sha:hash(prior.body),etag:prior.etag,lastModified:prior.lastModified,notPublished:false};}
 if(robots&&response.status===404){if(response.body)await response.body.cancel();return{url,body:new Uint8Array(),sha:hash(new Uint8Array()),etag:null,lastModified:null,notPublished:true};}
 if(!response.ok||!response.body){if(response.body)await response.body.cancel();if([401,403].includes(response.status))throw new SourceError('source_denied');if(response.status===429)throw new SourceError('throttled',retrySeconds(response.headers.get('retry-after')));throw new SourceError('fetch_failed');}
 const length=Number(response.headers.get('content-length')??0);if(!Number.isFinite(length)||length>max) {await response.body.cancel();throw new SourceError('invalid_document');}
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max)throw new SourceError('invalid_document');chunks.push(value);}}catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
 const body=new Uint8Array(size);let offset=0;for(const chunk of chunks){body.set(chunk,offset);offset+=chunk.length;}
 return{url,body,sha:hash(body),etag:safeHeader(response.headers.get('etag'),512),lastModified:safeHeader(response.headers.get('last-modified'),128),notPublished:false};
}
/** RFC9309-style group selection and longest matching rule; a malformed
 * applicable rule fails closed. Query paths are retained for matching. */
export function robotsAllows(text,url,{maxCrawlDelay=0}={}){
 if(typeof text!=='string'||text.length>300000||text.includes('\0')||/^\s*</.test(text))return false;
 const groups=[];let agents=[],rules=[],delays=[],seenRule=false;
 const flush=()=>{if(agents.length)groups.push({agents,rules,delays});agents=[];rules=[];delays=[];seenRule=false;};
 for(const raw of text.split(/\r?\n/)){
  const line=raw.replace(/#.*$/,'').trim();if(!line)continue;
  const m=/^([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(line);if(!m)return false;
  const key=m[1].toLowerCase(),value=m[2];
  if(key==='user-agent'){if(!/^(?:\*|[A-Za-z0-9_-]+)$/.test(value))return false;if(seenRule)flush();agents.push(value.toLowerCase());}
  else if(key==='allow'||key==='disallow'){
   if(!agents.length)return false;seenRule=true;
   if(value){if(!value.startsWith('/')||value.length>4096||/[\s\x00-\x1f\x7f]/.test(value)||/%(?![0-9a-f]{2})/i.test(value))return false;rules.push({allow:key==='allow',path:value});}
  }else if(key==='crawl-delay'){
   if(!agents.length||!/^\d+(?:\.\d+)?$/.test(value))return false;seenRule=true;delays.push(Number(value));
  }
 }
 flush();
 const token='ngxwall-research',scores=groups.map(g=>Math.max(-1,...g.agents.filter(a=>a!=='*'&&token.includes(a)).map(a=>a.length))),specificity=Math.max(-1,...scores);
 const selected=specificity>=0?groups.filter((g,i)=>scores[i]===specificity):groups.filter(g=>g.agents.includes('*'));
 if(selected.some(g=>g.delays.some(d=>!Number.isFinite(d)||d>maxCrawlDelay)))return false;
 // RFC9309 compares URI octets: decode unreserved escapes and normalize the
 // hex case of reserved escapes on both sides before longest-rule matching.
 const normalize=value=>value.replace(/%[0-9a-f]{2}/gi,escape=>{const c=String.fromCharCode(parseInt(escape.slice(1),16));return /[A-Za-z0-9._~-]/.test(c)?c:escape.toUpperCase();});
 const target=normalize(new URL(url).pathname+new URL(url).search);let best=-1,allowed=true;
 for(const group of selected)for(const rule of group.rules){
  const path=normalize(rule.path),pattern=path.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replaceAll('*','.*').replace(/\\\$$/,'$');let match;
  try{match=new RegExp('^'+pattern).test(target);}catch{return false;}
  if(match&&(path.length>best||(path.length===best&&rule.allow))){best=path.length;allowed=rule.allow;}
 }
 return allowed;
}
