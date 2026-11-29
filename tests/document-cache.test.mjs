import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadNgxPdf } from '../lib/market/download.mjs';

const url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2020-11-2026.pdf';
const bytes=new TextEncoder().encode('%PDF-test');
const noDelay=async()=>{};
test('conditional request reuses a source-validated cached document',async()=>{
  let entry=null, calls=0, header;
  const cache={get:async()=>entry,put:async(_url,value)=>{entry=value}};
  const fetcher=async(_url,opts)=>{
    calls++; header=opts.headers['If-None-Match'];
    return calls===1 ? new Response(bytes,{status:200,headers:{etag:'"v1"'}}) : new Response(null,{status:304});
  };
  assert.deepEqual(await downloadNgxPdf(url,fetcher,noDelay,cache),bytes);
  assert.deepEqual(await downloadNgxPdf(url,fetcher,noDelay,cache),bytes);
  assert.equal(header,'"v1"');
});
test('missing or corrupt cache never turns unsolicited 304 into a source document',async()=>{
  for (const entry of [null,{body:new TextEncoder().encode('broken'),etag:'"v1"',lastModified:null}]) {
    const cache={get:async()=>entry,put:async()=>{throw Error('unexpected write')}};
    await assert.rejects(downloadNgxPdf(url,async(_url,opts)=>{
      assert.equal(opts.headers['If-None-Match'],undefined);
      return new Response(null,{status:304});
    },noDelay,cache),/304 without valid cached document/);
  }
});
test('conditional cache is not stale fallback during source failure',async()=>{
  const cache={get:async()=>({body:bytes,etag:'"v1"',lastModified:null}),put:async()=>{}};
  await assert.rejects(downloadNgxPdf(url,async()=>new Response(null,{status:503}),noDelay,cache),/NGX response 503/);
});
test('last-modified validation and a changed source replace the stored body',async()=>{
  let entry={body:bytes,etag:null,lastModified:'Fri, 20 Nov 2026 17:00:00 GMT'};
  const updated=new TextEncoder().encode('%PDF-updated');
  const cache={get:async()=>entry,put:async(_url,value)=>{entry=value}};
  const result=await downloadNgxPdf(url,async(_url,opts)=>{
    assert.equal(opts.headers['If-Modified-Since'],'Fri, 20 Nov 2026 17:00:00 GMT');
    return new Response(updated,{headers:{etag:'"v2"'}});
  },noDelay,cache);
  assert.deepEqual(result,updated);assert.equal(entry.etag,'"v2"');assert.deepEqual(entry.body,updated);
});
