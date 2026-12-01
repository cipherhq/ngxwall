import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {publicationListing,fetchPublicationIndex,verifiedPublicationCache,NGX_PUBLICATION_INDEX_URL,MAX_INDEX_BYTES} from '../lib/market/publication-index.mjs';
import {ngxPolicyAllows,policyHash} from '../lib/market/ngx-policy-fetch.mjs';
const date='2026-12-01',url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2001-12-2026.pdf';
const row={Title:'DAILY SUMMARY FOR 01-12-2026',EncodedAbsUrl:url,Expiry_Date:'2026-12-29T23:00:00Z'};
const body=rows=>new TextEncoder().encode(JSON.stringify({d:{results:rows,__next:'https://untrusted.invalid/never-follow'}}));
const cache=(bytes,extra={})=>({body_base64:Buffer.from(bytes).toString('base64'),body_sha256:createHash('sha256').update(bytes).digest('hex'),etag:'"sealed"',last_modified:null,...extra});
const response=bytes=>new Response(bytes,{headers:{'Content-Type':'application/json;odata=verbose;charset=utf-8',etag:'"new"'}});
test('only an exact unique dated official title and literal URL is publication; expiry and unrelated dates are not',()=>{
 assert.deepEqual(publicationListing(body([row]),date),{published:true,rows:1});
 const old={...row,Title:'DAILY SUMMARY FOR 30-11-2026',EncodedAbsUrl:url.replace('01-12','30-11'),Expiry_Date:'2026-12-01T23:00:00Z'};
 assert.deepEqual(publicationListing(body([old]),date),{published:false,rows:1});
 assert.deepEqual(publicationListing(body([]),date),{published:false,rows:0});
 assert.throws(()=>publicationListing(body([row,row]),date));
 assert.throws(()=>publicationListing(body([{...row,Title:'DAILY SUMMARY FOR 30-11-2026'}]),date));
});
test('malformed JSON, UTF8, shape, rows and field sizes fail closed',()=>{
 for(const bytes of[new Uint8Array([0xff,0xff]),new TextEncoder().encode('{'),new TextEncoder().encode('null'),new TextEncoder().encode('{"d":{"results":null}}'),body(Array(101).fill(row)),body([{...row,Title:'x'.repeat(251)}]),body([{...row,EncodedAbsUrl:42}]),body([{...row,Expiry_Date:{date}}]),new Uint8Array(MAX_INDEX_BYTES+1)])assert.throws(()=>publicationListing(bytes,date));
 assert.throws(()=>publicationListing(body([row]),'2026-02-30'));
});
test('conflicting title URL, host, scheme, port, path, userinfo, fragment, query and encoding aliases cannot grant publication',()=>{
 const variants=[url.replace('https:','http:'),url.replace('doclib.ngxgroup.com','evil.invalid'),url.replace('.com/','.com:443/'),url.replace('https://','https://u@'),url+'#page=1',url+'?x=1',url.replace('%20',' '),url.replace('DownloadsContent','downloadscontent'),url.replace('01-12','02-12')];
 for(const u of variants)assert.throws(()=>publicationListing(body([{...row,EncodedAbsUrl:u}]),date));
});
test('admission precedes exactly one fixed-origin request, with fixed Accept/user agent and no redirects',async()=>{
 const calls=[];let count=0;
 const result=await fetchPublicationIndex({date,admit:async()=>{calls.push('CAS');return true;},fetcher:async(u,o)=>{calls.push('fetch');assert.equal(u,NGX_PUBLICATION_INDEX_URL);assert.equal(o.headers.Accept,'application/json;odata=verbose');assert.match(o.headers['User-Agent'],/^ngxwall/);assert.equal(o.redirect,'error');assert.equal(o.cache,'no-store');count++;return response(body([row]));}});
 assert.deepEqual(calls,['CAS','fetch']);assert.equal(count,1);assert.equal(result.published,true);assert.equal(result.revalidated,false);
 let denied=0;await assert.rejects(fetchPublicationIndex({date,admit:async()=>false,fetcher:async()=>{denied++;return response(body([row]));}}),e=>e.category==='admission');assert.equal(denied,0);
});
test('absence consumes only an index request and never follows next links or requests a PDF',async()=>{
 let calls=0;const result=await fetchPublicationIndex({date,admit:async()=>true,fetcher:async u=>{assert.equal(u,NGX_PUBLICATION_INDEX_URL);calls++;return response(body([]));}});assert.equal(calls,1);assert.equal(result.published,false);
});
test('real conditional304 requires exact hash-verified cache and actual validator request',async()=>{
 const bytes=body([row]);let calls=0;
 const result=await fetchPublicationIndex({date,cached:cache(bytes),admit:async()=>true,fetcher:async(u,o)=>{assert.equal(o.headers['If-None-Match'],'"sealed"');calls++;return new Response(null,{status:304});}});
 assert.equal(calls,1);assert.equal(result.published,true);assert.equal(result.revalidated,true);assert.deepEqual(result.body,bytes);
 for(const prior of[null,cache(bytes,{etag:null}),cache(bytes,{body_sha256:'0'.repeat(64)}),cache(new TextEncoder().encode('not json'))])await assert.rejects(fetchPublicationIndex({date,cached:prior,admit:async()=>true,fetcher:async()=>new Response(null,{status:304})}));
 assert.throws(()=>verifiedPublicationCache(cache(bytes,{body_base64:'%%%'}),date));
});
test('source failures consume no hidden retry and preserve finite denial/throttle diagnostics',async()=>{
 for(const [status,category,code]of[[401,'source_denied','ngx_source_denied'],[403,'source_denied','ngx_source_denied'],[404,'source_http',undefined],[500,'source_http',undefined],[429,'throttled','ngx_source_throttled']]){
  let calls=0;await assert.rejects(fetchPublicationIndex({date,admit:async()=>true,fetcher:async()=>{calls++;return new Response('untrusted secret message',{status,headers:{'Retry-After':'40'}});}}),e=>e.category===category&&e.httpStatus===status&&e.code===code&&!e.message.includes('secret'));
  assert.equal(calls,1);
 }
 let calls=0;await assert.rejects(fetchPublicationIndex({date,admit:async()=>true,fetcher:async()=>{calls++;throw new DOMException('untrusted request detail','AbortError');}}),e=>e.category==='transport'&&!e.message.includes('untrusted'));assert.equal(calls,1);
});
test('unexpected content type, oversized declared/streamed bodies and malformed current200 all fail closed',async()=>{
 const make=[()=>new Response('<html/>',{headers:{'Content-Type':'text/html'}}),()=>new Response('{}',{headers:{'Content-Type':'application/json','Content-Length':String(MAX_INDEX_BYTES+1)}}),()=>new Response(new Uint8Array(MAX_INDEX_BYTES+1),{headers:{'Content-Type':'application/json'}}),()=>response(new TextEncoder().encode('{}'))];
 for(const fn of make)await assert.rejects(fetchPublicationIndex({date,admit:async()=>true,fetcher:async()=>fn()}),e=>e.category==='invalid_listing');
});
test('policy URL extension is only literal index equality and still observes exact applicable robots rules',()=>{
 const empty=new Uint8Array(),notPublished={body_base64:'',body_sha256:policyHash(empty),not_published:true,etag:null,last_modified:null};
 assert.equal(ngxPolicyAllows(notPublished,NGX_PUBLICATION_INDEX_URL),true);
 for(const u of[NGX_PUBLICATION_INDEX_URL+'&$top=100',NGX_PUBLICATION_INDEX_URL.replace('eq%201','eq%2010'),NGX_PUBLICATION_INDEX_URL.replace('doclib.ngxgroup.com','evil.invalid'),NGX_PUBLICATION_INDEX_URL.toLowerCase()])assert.throws(()=>ngxPolicyAllows(notPublished,u));
 const deny=new TextEncoder().encode('User-agent: *\nDisallow: /_api/\n');assert.equal(ngxPolicyAllows({...notPublished,body_base64:Buffer.from(deny).toString('base64'),body_sha256:policyHash(deny),not_published:false},NGX_PUBLICATION_INDEX_URL),false);
});

test('known source controls survive rejecting, throwing and pending body cancellation',async()=>{
 for(const status of[401,403,429])for(const mode of['reject','throw','pending']){let calls=0,cancels=0;const operation=fetchPublicationIndex({date,admit:async()=>true,fetcher:async()=>{calls++;return{status,headers:new Headers({'Retry-After':'40'}),body:{cancel(){cancels++;if(mode==='throw')throw Error('cleanup');return mode==='reject'?Promise.reject(Error('cleanup')):new Promise(()=>{});}}};}});
 await assert.rejects(operation,e=>e.httpStatus===status&&e.code===(status===429?'ngx_source_throttled':'ngx_source_denied')&&(status!==429||e.retryAfterSeconds===40));assert.equal(calls,1);assert.equal(cancels,1);
 }
});
