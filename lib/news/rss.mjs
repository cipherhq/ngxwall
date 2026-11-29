import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { createHash } from 'node:crypto';
export const MAX_FEED_BYTES=1_000_000;
export const MAX_ITEMS=200;
export const MAX_EXCERPT_CHARACTERS=500;
export const USER_AGENT='ngxwall/0.1 (+https://ngxwall.vercel.app; private research)';
export function safeArticleUrl(raw,hosts){
 if(typeof raw!=='string'||raw.length>2048)throw Error('Invalid article URL');
 const u=new URL(raw.trim());
 if(u.protocol!=='https:'||u.username||u.password||u.port||!hosts.includes(u.hostname)||u.hostname.endsWith('.'))throw Error('Unsafe article URL');
 u.hash='';for(const k of [...u.searchParams.keys()])if(/^utm_/i.test(k)||['fbclid','gclid'].includes(k))u.searchParams.delete(k);
 return u.toString();
}
export function normalizedHeadline(value){return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g,' ').trim();}
function text(value){
 if(typeof value==='string'||typeof value==='number')return String(value);
 if(value&&typeof value==='object'&&typeof value['#text']==='string')return value['#text'];
 return '';
}
function decode(value){return value.replace(/&#(x[0-9a-f]+|\d+);/gi,(_,s)=>{const n=s[0].toLowerCase()==='x'?parseInt(s.slice(1),16):Number(s);if(n<32||n>0x10ffff||(n>=0xd800&&n<=0xdfff))throw Error('Invalid character');return String.fromCodePoint(n)}).replace(/&(amp|lt|gt|quot|apos);/g,(_,s)=>({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"}[s]));}
/** A bounded extraction from RSS description/Atom summary only. Never article content.
 * Malformed descriptions fail to unavailable context without discarding a headline. */
export function feedExcerpt(value){
 try{
  let raw=text(value);
  if(!raw&&value&&typeof value==='object'){
   // Atom XHTML summaries are already parsed objects. Walk only the summary,
   // with a node/depth bound; attributes and executable/non-text elements vanish.
   const pending=[value],parts=[];let visited=0;
   while(pending.length){
    const item=pending.pop();if(++visited>2000)return null;
    if(typeof item==='string'||typeof item==='number'){parts.push(String(item));continue;}
    if(!item||typeof item!=='object')continue;
    if(Array.isArray(item)){pending.push(...[...item].reverse());continue;}
    for(const[key,child]of Object.entries(item).reverse()){
     if(key.startsWith('@_')||['script','style','img','iframe','object','svg','video','audio'].includes(key.toLowerCase()))continue;
     pending.push(child);
    }
   }
   raw=parts.join(' ');
  }
  if(!raw)return null;
  for(let i=0;i<3;i++){const next=decode(raw).replace(/&nbsp;/gi,' ').replace(/&(ndash|mdash|lsquo|rsquo|ldquo|rdquo|hellip);/gi,(_,key)=>({ndash:'–',mdash:'—',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',hellip:'…'}[key.toLowerCase()]));if(next===raw)break;raw=next;}
  // Normalize compatibility brackets before removing markup: optional context
  // must never become markup only after the sanitizer has already run.
  raw=raw.normalize('NFKC');
  raw=raw.replace(/<!--[\s\S]*?(?:-->|$)/g,' ').replace(/<\s*(script|style|iframe|object|svg|video|audio)\b[^>]*>[\s\S]*?(?:<\/\s*\1\s*>|$)/gi,' ').replace(/<[^>]*>/g,' ').replace(/[<>]/g,' ');
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]|\p{Surrogate}/u.test(raw))return null;
  const result=Array.from(raw.replace(/\s+/g,' ').trim()).slice(0,MAX_EXCERPT_CHARACTERS).join('');
  return result||null;
 }catch{return null;}
}
export function parseFeed(xml,articleHosts,now=new Date()){
 if(typeof xml!=='string'||Buffer.byteLength(xml)>MAX_FEED_BYTES||/<!\s*(DOCTYPE|ENTITY)/i.test(xml)||xml.includes('\u0000'))throw Error('Unsafe feed');
 if(XMLValidator.validate(xml)!==true)throw Error('Malformed feed');
 const tree=new XMLParser({ignoreAttributes:false,processEntities:false,parseTagValue:false,trimValues:true,removeNSPrefix:true}).parse(xml);
 let entries,atom=false;
 if(tree.rss&&Object.hasOwn(tree.rss,'channel'))entries=tree.rss.channel?.item??[];else if(Object.hasOwn(tree,'feed')){entries=tree.feed.entry??[];atom=true;}else throw Error('Unsupported feed');
 if(!Array.isArray(entries))entries=[entries];
 if(entries.length>MAX_ITEMS)throw Error('Feed item limit exceeded');
 const records=[];let rejected=0;
 for(const e of entries){try{
   const headline=decode(text(e.title)).trim();
   if(!headline||headline.length>500||/[\u0000-\u001f\u007f]/.test(headline)||/<[^>]*>/.test(headline))throw Error('Invalid headline');
   let link=e.link;
   if(atom){const links=Array.isArray(link)?link:[link];link=links.find(v=>v&&typeof v==='object'&&(!v['@_rel']||v['@_rel']==='alternate'))?.['@_href'];}
   const url=safeArticleUrl(decode(text(link)),articleHosts);
   const publishedAt=new Date(text(atom?(e.published??e.updated):e.pubDate));
   if(!Number.isFinite(publishedAt.getTime())||publishedAt.getTime()>now.getTime()+300_000)throw Error('Invalid publication date');
   records.push({headline,url,publishedAt:publishedAt.toISOString(),normalizedHeadline:normalizedHeadline(headline),itemKey:createHash('sha256').update(url).digest('hex'),excerpt:feedExcerpt(atom?e.summary:e.description)});
 }catch{rejected++;}}
 if(entries.length>0&&!records.length)throw Error('No valid feed items');
 return {records,rejected,empty:entries.length===0};
}
// null means a source-requested delay cannot fit the SQL integer interval:
// persist an indefinite pause rather than retry earlier than requested.
export function retryDelay(failures,retryAfter,now=Date.now()){
 const base=Math.min(86400,1800*2**Math.min(Math.max(failures,0),5));
 if(!retryAfter)return base;
 const header=retryAfter.trim();let seconds;
 if(/^\d+$/.test(header)){
  const significant=header.replace(/^0+/,'')||'0';
  if(significant.length>10)return null;
  seconds=Number(significant);
 }else{
  const deadline=Date.parse(header);
  if(!Number.isFinite(deadline))return base;
  seconds=Math.max(0,Math.ceil((deadline-now)/1000));
 }
 if(!Number.isSafeInteger(seconds)||seconds>2147483647)return null;
 return Math.max(base,seconds);
}
export async function downloadFeed(source,{fetchImpl=fetch,now=new Date(),beforeFetch=async()=>{}}={}){
 const start=new URL(source.feed_url);if(start.protocol!=='https:'||start.username||start.password||start.port||!source.feed_hosts.includes(start.hostname))throw Error('Unsafe feed endpoint');
 const headers={'User-Agent':USER_AGENT,Accept:'application/rss+xml, application/atom+xml, application/xml, text/xml'};
 if(source.etag)headers['If-None-Match']=source.etag;if(source.last_modified)headers['If-Modified-Since']=source.last_modified;
 let url=start;
 const signal=AbortSignal.timeout(10_000);
 for(let redirect=0;redirect<3;redirect++){
  const options={headers,redirect:'manual',signal,cache:'no-store'};
  await beforeFetch();
  const response=await fetchImpl(url,options);
  if([301,302,303,307,308].includes(response.status)){
   const next=new URL(response.headers.get('location')??'',url);await response.body?.cancel();
   if(!response.headers.get('location')||next.protocol!=='https:'||next.username||next.password||next.port||!source.feed_hosts.includes(next.hostname))throw Error('Unsafe feed redirect');url=next;continue;
  }
  if(response.status===304){if(!headers['If-None-Match']&&!headers['If-Modified-Since'])throw Error('Unsolicited not-modified response');return {notModified:true,etag:source.etag,lastModified:source.last_modified,records:[],rejected:0};}
  if(!response.ok){await response.body?.cancel();const error=new Error('Source unavailable');error.retryAfter=response.headers.get('retry-after');throw error;}
  if(Number(response.headers.get('content-length'))>MAX_FEED_BYTES){await response.body?.cancel();throw Error('Oversized feed');}
  const reader=response.body?.getReader();if(!reader)throw Error('Missing source body');
  const chunks=[];let length=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX_FEED_BYTES)throw Error('Oversized feed');chunks.push(value);}}finally{await reader.cancel();}
  const xml=Buffer.concat(chunks).toString('utf8');
  return {...parseFeed(xml,source.article_hosts,now),notModified:false,etag:response.headers.get('etag')?.slice(0,500)??null,lastModified:response.headers.get('last-modified')?.slice(0,200)??null};
 }
 throw Error('Too many feed redirects');
}
