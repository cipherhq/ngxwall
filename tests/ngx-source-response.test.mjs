import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadNgxPdf} from '../lib/market/download.mjs';
const url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2027-11-2026.pdf';
const cache={get:async()=>null,put:async()=>{},admit:async()=>true};
test('source denial and bounded Retry-After survive download errors without hidden retries',async()=>{for(const status of [401,403]){let calls=0;await assert.rejects(downloadNgxPdf(url,async()=>{calls++;return new Response('denied',{status});},undefined,cache),e=>e.code==='ngx_source_denied');assert.equal(calls,1);}for(const [raw,seconds]of [['600',600],[null,60],['0',1]]){let calls=0;await assert.rejects(downloadNgxPdf(url,async()=>{calls++;return new Response('throttled',{status:429,headers:raw?{'Retry-After':raw}:{}});},undefined,cache),e=>e.code==='ngx_source_throttled'&&e.retryAfterSeconds===seconds);assert.equal(calls,1);}await assert.rejects(downloadNgxPdf(url,async()=>new Response('throttled',{status:429,headers:{'Retry-After':'99999999999999999'}}),undefined,cache),e=>e.code==='ngx_source_denied');});
