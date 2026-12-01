import{lookup}from'node:dns/promises';
import{request}from'node:https';
import{isIP}from'node:net';
import{createGunzip,createInflate,createBrotliDecompress}from'node:zlib';
import{createHash}from'node:crypto';
import{PRIMARY_TARGETS}from'./manifest.mjs';
import{USER_AGENT,retrySeconds}from'../market-strip/source-fetch.mjs';
export const PRIMARY_MAX_BYTES=40*1024*1024,PRIMARY_MAX_PAGES=400;
export class PrimaryDeferred extends Error{}
export class PrimaryControlError extends Error{}
export class PrimaryDocumentError extends Error{constructor(reason,status=null){super(reason);this.reason=reason;this.status=status;}}
export class PrimaryHttpError extends PrimaryDocumentError{constructor(status,retryAfter){super(status===429?'throttled':status===401||status===403?'source_denied':'http_failed',status);if(this.reason==='source_denied')this.code='ngx_source_denied';if(status===429){this.code='ngx_source_throttled';this.retryAfterSeconds=retrySeconds(retryAfter);}}}
function ipv4(value){if(isIP(value)!==4)return null;return value.split('.').reduce((n,v)=>(n<<8n)+BigInt(v),0n);}
function ipv6(value){if(isIP(value)!==6||value.includes('%'))return null;let text=value.toLowerCase();if(text.includes('.')){const i=text.lastIndexOf(':'),v=ipv4(text.slice(i+1));if(v===null)return null;text=text.slice(0,i+1)+(v>>16n).toString(16)+':'+(v&65535n).toString(16);}const parts=text.split('::');if(parts.length>2)return null;const left=parts[0]?parts[0].split(':'):[],right=parts[1]?parts[1].split(':'):[];const full=parts.length===2?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left;if(full.length!==8)return null;return full.reduce((n,x)=>(n<<16n)+BigInt('0x'+x),0n);}
function publicV4(n){const blocked=[['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]];return!blocked.some(([base,bits])=>n>>BigInt(32-bits)===ipv4(base)>>BigInt(32-bits));}
export function publicAddress(value){const four=ipv4(value);if(four!==null)return publicV4(four);const six=ipv6(value);if(six===null)return false;if(six>>32n===65535n)return publicV4(six&0xffffffffn);// Only IANA allocated RIR blocks; unlisted 2000::/3 is RESERVED.
 // https://www.iana.org/assignments/ipv6-unicast-address-assignments/
 const allocated=[['2001:200::',23],['2001:400::',23],['2001:600::',23],['2001:800::',22],['2001:c00::',23],['2001:e00::',23],['2001:1200::',23],['2001:1400::',22],['2001:1800::',23],['2001:1a00::',23],['2001:1c00::',22],['2001:2000::',19],['2001:4000::',23],['2001:4200::',23],['2001:4400::',23],['2001:4600::',23],['2001:4800::',23],['2001:4a00::',23],['2001:4c00::',23],['2001:5000::',20],['2001:8000::',19],['2001:a000::',20],['2001:b000::',20],['2003::',18],['2400::',12],['2410::',12],['2600::',12],['2610::',23],['2620::',23],['2630::',12],['2800::',12],['2a00::',12],['2a10::',12],['2c00::',12]];
 if(!allocated.some(([base,bits])=>six>>BigInt(128-bits)===ipv6(base)>>BigInt(128-bits)))return false;return six>>96n!==ipv6('2001:db8::')>>96n;}
const addressIdentity=value=>{const four=ipv4(value);if(four!==null)return'4:'+four;const six=ipv6(value);return six!==null&&six>>32n===65535n?'4:'+(six&0xffffffffn):'6:'+six;};
/** Fixed source only, pinned DNS at connect, TLS hostname verification retained.
 * Dependency injection is for synthetic offline transport tests, never UI input. */
export async function fetchPrimaryPdf(url,{admit,lookupFn=lookup,requestFn=request,timeoutMs=30000,deadlineAt=Date.now()+30000}={}){
 if(!PRIMARY_TARGETS.some(t=>t.url===url)||typeof admit!=='function'||timeoutMs!==30000||!Number.isFinite(deadlineAt)||deadlineAt>Date.now()+55000)throw new PrimaryDocumentError('url_denied');
 if(deadlineAt<=Date.now())throw new PrimaryDeferred('Source deadline elapsed');
 const expiresAt=Math.min(Date.now()+30000,deadlineAt),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),expiresAt-Date.now());timer.unref?.();let req,abortListener;
 try{
  const aborted=new Promise((_,reject)=>{abortListener=()=>reject(new PrimaryDocumentError('timeout'));controller.signal.addEventListener('abort',abortListener,{once:true});});
  const addresses=await Promise.race([lookupFn('doclib.ngxgroup.com',{all:true,verbatim:true}),aborted]);
  if(!Array.isArray(addresses)||!addresses.length||addresses.some(x=>!publicAddress(x.address)||isIP(x.address)!==x.family))throw new PrimaryDocumentError('destination_unsafe');
  const pinned=addresses[0],options={agent:false,autoSelectFamily:false,method:'GET',headers:{'User-Agent':USER_AGENT,Accept:'application/pdf','Accept-Encoding':'gzip, deflate, br'},servername:'doclib.ngxgroup.com',rejectUnauthorized:true,signal:controller.signal,lookup:(_host,opts,callback)=>opts.all?callback(null,[pinned]):callback(null,pinned.address,pinned.family)};
  let startedAt=null;
  if(controller.signal.aborted)throw new PrimaryDocumentError('timeout');
  let granted;try{granted=await Promise.race([admit(controller.signal),aborted]);}catch{throw new PrimaryControlError('Primary admission result unavailable; preserve durable request accounting');}
  if(controller.signal.aborted||Date.now()>=expiresAt)throw new PrimaryControlError('Primary admission returned after source deadline');
  if(!granted)throw new PrimaryDeferred('Source request not admitted');
  const response=await Promise.race([new Promise((resolve,reject)=>{
   let connectionSafe=false;
   req=requestFn(url,options,res=>{if(!connectionSafe){res.destroy();reject(new PrimaryDocumentError('destination_unsafe'));return;}resolve(res);});
   req.on('socket',socket=>{socket.once('secureConnect',()=>{if(socket.authorized!==true||!publicAddress(socket.remoteAddress??'')||addressIdentity(socket.remoteAddress)!==addressIdentity(pinned.address)){req.destroy(new PrimaryDocumentError('destination_unsafe'));return;}connectionSafe=true;});});
   req.once('finish',()=>{startedAt=new Date().toISOString();});req.on('error',reject);req.end();
  }),aborted]);
  if(response.statusCode!==200){response.destroy();throw new PrimaryHttpError(response.statusCode,response.headers['retry-after']);}
  const media=String(response.headers['content-type']??'').split(';')[0].trim().toLowerCase();if(media!=='application/pdf'){response.destroy();throw new PrimaryDocumentError('media_invalid',200);}
  const encoding=String(response.headers['content-encoding']??'identity').trim().toLowerCase();
  const length=Number(response.headers['content-length']??0);if(!Number.isFinite(length)||length<0||(encoding==='identity'&&length>PRIMARY_MAX_BYTES)){response.destroy();throw new PrimaryDocumentError('body_limit',200);}
  let bodyStream=response;
  if(encoding==='gzip')bodyStream=response.pipe(createGunzip());else if(encoding==='deflate')bodyStream=response.pipe(createInflate());else if(encoding==='br')bodyStream=response.pipe(createBrotliDecompress());else if(encoding!=='identity'){response.destroy();throw new PrimaryDocumentError('encoding_invalid',200);}
  const abortBody=()=>bodyStream.destroy(new PrimaryDocumentError('timeout'));controller.signal.addEventListener('abort',abortBody,{once:true});
  response.on('error',error=>bodyStream.destroy(error));
  response.on('aborted',()=>bodyStream.destroy(new PrimaryDocumentError('transport_failed')));
  const chunks=[];let bytes=0;
  try{for await(const chunk of bodyStream){bytes+=chunk.length;if(bytes>PRIMARY_MAX_BYTES)throw new PrimaryDocumentError('body_limit',200);chunks.push(chunk);}}finally{controller.signal.removeEventListener('abort',abortBody);bodyStream.destroy();response.destroy();}
  if(controller.signal.aborted||Date.now()>=expiresAt)throw new PrimaryDocumentError('timeout');
  const body=new Uint8Array(Buffer.concat(chunks,bytes));if(body.length<5||Buffer.from(body.subarray(0,5)).toString('ascii')!=='%PDF-')throw new PrimaryDocumentError('pdf_invalid',200);
  if(startedAt===null)throw new PrimaryDocumentError('transport_failed');
  return{body,sha256:createHash('sha256').update(body).digest('hex'),bytes,status:200,media,startedAt,completedAt:new Date().toISOString()};
 }catch(error){req?.destroy();if(error instanceof PrimaryDeferred||error instanceof PrimaryControlError||error instanceof PrimaryDocumentError)throw error;if(controller.signal.aborted)throw new PrimaryDocumentError('timeout');throw new PrimaryDocumentError('transport_failed');}
 finally{clearTimeout(timer);if(abortListener)controller.signal.removeEventListener('abort',abortListener);}
}
