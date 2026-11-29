import test from 'node:test';
import assert from 'node:assert/strict';
import {parseFeed,safeArticleUrl,downloadFeed,retryDelay,MAX_FEED_BYTES} from '../lib/news/rss.mjs';
const now=new Date('2026-11-29T12:00:00Z');
const item=(title='Example &amp; headline',link='https://punchng.com/example/',date='Sun, 29 Nov 2026 11:00:00 GMT')=>`<item><title>${title}</title><link>${link}</link><pubDate>${date}</pubDate><description>PRIVATE ARTICLE TEXT</description></item>`;
const rss=items=>`<?xml version="1.0"?><rss version="2.0"><channel>${items}</channel></rss>`;
const source={feed_url:'https://rss.punchng.com/v1/category/latest_news',feed_hosts:['rss.punchng.com'],article_hosts:['punchng.com'],etag:'"known"',last_modified:'Sun, 29 Nov 2026 10:00:00 GMT'};
test('RSS and Atom extract only permitted attributed text with actual dates',()=>{
 const {records}=parseFeed(rss(item()),['punchng.com'],now);assert.equal(records[0].headline,'Example & headline');assert.equal(records[0].publishedAt,'2026-11-29T11:00:00.000Z');assert.equal(Object.keys(records[0]).length,6);assert.equal(records[0].excerpt,'PRIVATE ARTICLE TEXT');
 const atom='<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Atom</title><link href="https://punchng.com/atom/"/><published>2026-11-29T10:00:00Z</published></entry></feed>';
 assert.equal(parseFeed(atom,['punchng.com'],now).records[0].headline,'Atom');
});
test('XML external entities, malformed and oversized feeds are rejected',()=>{
 for(const xml of ['<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]>'+rss(item()),rss(item()).slice(0,-6),'x'.repeat(MAX_FEED_BYTES+1)])assert.throws(()=>parseFeed(xml,['punchng.com'],now));
 assert.throws(()=>parseFeed(rss(item().repeat(201)),['punchng.com'],now),/limit/);
 assert.throws(()=>parseFeed(rss(item('&lt;script&gt;bad&lt;/script&gt;')),['punchng.com'],now),/No valid/);
});
test('unsafe URLs and fabricated dates are rejected per item, not silently substituted',()=>{
 for(const url of ['http://punchng.com/a','https://evil.example/a','https://punchng.com@127.0.0.1/a','https://punchng.com:443/a','https://127.0.0.1/a','javascript:alert(1)']){
  if(url==='https://punchng.com:443/a')continue; // URL normalizes default TLS port.
  assert.throws(()=>safeArticleUrl(url,['punchng.com']));
 }
 const result=parseFeed(rss(item()+item('Future','https://punchng.com/future/','Sun, 29 Nov 2026 13:00:00 GMT')+item('No time','https://punchng.com/no/','bad')),['punchng.com'],now);
 assert.equal(result.records.length,1);assert.equal(result.rejected,2);
 assert.equal(safeArticleUrl('https://punchng.com/a/?utm_source=x&important=1#fragment',['punchng.com']),'https://punchng.com/a/?important=1');
 assert.equal(parseFeed(rss(''),['punchng.com'],now).empty,true);
});
test('conditional downloads retain validators without persisting feed bodies',async()=>{
 let sent;const r=await downloadFeed(source,{fetchImpl:async(url,options)=>{sent={url,options};return new Response(null,{status:304})},now});
 assert.equal(r.notModified,true);assert.equal(sent.options.headers['If-None-Match'],'"known"');assert.equal(sent.options.headers['If-Modified-Since'],source.last_modified);assert.match(sent.options.headers['User-Agent'],/ngxwall/);assert.deepEqual(r.records,[]);
});
test('redirects never contact unverified hosts or fetch article links',async()=>{
 let calls=0;await assert.rejects(downloadFeed(source,{fetchImpl:async()=>{calls++;return new Response(null,{status:302,headers:{location:'https://127.0.0.1/private'}})},now}),/Unsafe feed redirect/);assert.equal(calls,1);
 calls=0;const r=await downloadFeed(source,{fetchImpl:async()=>{calls++;return new Response(rss(item()),{headers:{'content-type':'application/rss+xml',etag:'"new"'}})},now});assert.equal(calls,1);assert.equal(r.records.length,1);assert.equal(r.etag,'"new"');
 await assert.rejects(downloadFeed(source,{fetchImpl:async()=>new Response('abc',{headers:{'content-length':String(MAX_FEED_BYTES+1)}}),now}),/Oversized/);
});
test('backoff is bounded exponential and honors Retry-After',()=>{assert.equal(retryDelay(0),1800);assert.equal(retryDelay(2),7200);assert.equal(retryDelay(100),57600);assert.equal(retryDelay(0,'7200'),7200);assert.equal(retryDelay(0,'Sun, 29 Nov 2026 14:00:00 GMT',now.getTime()),7200);assert.equal(retryDelay(100,'9999999'),9999999);});
test('source stop denies a redirected request before any second network send',async()=>{
 let sends=0,admissions=0;
 await assert.rejects(downloadFeed(source,{now,beforeFetch:async()=>{admissions++;if(admissions>1)throw Error('Stopped source')},fetchImpl:async()=>{sends++;return new Response(null,{status:302,headers:{location:'https://rss.punchng.com/new-feed'}})}}),/Stopped source/);
 assert.equal(admissions,2);assert.equal(sends,1);
});

test('Retry-After longer than a day is honored and unrepresentable delays pause indefinitely',()=>{
 assert.equal(retryDelay(0,'172800',now.getTime()),172800);
 assert.equal(retryDelay(0,'Tue, 01 Dec 2026 12:00:00 GMT',now.getTime()),172800);
 assert.equal(retryDelay(0,'2147483647',now.getTime()),2147483647);
 assert.equal(retryDelay(0,'2147483648',now.getTime()),null);
 assert.equal(retryDelay(0,'99999999999999999999999999999',now.getTime()),null);
 assert.equal(retryDelay(0,'Wed, 01 Jan 2100 00:00:00 GMT',now.getTime()),null);
 assert.equal(retryDelay(0,'not a retry date',now.getTime()),1800);
});

test('a 304 without a sent conditional validator fails even after a previous successful poll',async()=>{
 const withoutValidators={...source,etag:null,last_modified:null,last_success_at:'2026-11-28T10:00:00Z'};
 await assert.rejects(downloadFeed(withoutValidators,{now,fetchImpl:async(_url,options)=>{assert.equal(options.headers['If-None-Match'],undefined);assert.equal(options.headers['If-Modified-Since'],undefined);return new Response(null,{status:304})}}),/Unsolicited/);
});
