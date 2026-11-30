import test from'node:test';import assert from'node:assert/strict';
import {RECOVERY_DOCUMENTS,recoveryDocumentUrl,validateRecoverySummary,recoveryPdfFetch}from'../lib/market/recovery-policy.mjs';
import {downloadNgxPdf}from'../lib/market/download.mjs';
test('exact frozen five documents have15 lifetime attempts and no October30 summary or sixth URL',()=>{
 assert.equal(RECOVERY_DOCUMENTS.length,5);assert.equal(RECOVERY_DOCUMENTS.reduce((n,d)=>n+d.maximumAttempts,0),15);
 assert.deepEqual(RECOVERY_DOCUMENTS.map(d=>d.date+':'+d.kind),['2026-10-30:shares','2026-11-05:summary','2026-11-05:shares','2026-11-09:summary','2026-11-09:shares']);
 for(const d of RECOVERY_DOCUMENTS)assert.equal(recoveryDocumentUrl(d.date,d.kind),d.url);
 for(const[date,kind]of[['2026-10-30','summary'],['2026-11-06','shares'],['2026-11-05','coverpage'],['2026-11-05?other','summary']])assert.throws(()=>recoveryDocumentUrl(date,kind),/not authorized/);
});
test('cached-only source metadata is not satisfied by header/size alone; no public production PDF fixture',()=>{
 const header='Prices for Securities Traded as of 30/10/2026\nPrinted 30/10/2026 16:16:56.056';
 assert.throws(()=>validateRecoverySummary(new Uint8Array(77209),header,27,'2026-10-30'),/cached_summary_invalid/);
 assert.throws(()=>validateRecoverySummary(new Uint8Array(),header,27,'2026-11-05'),/invalid_document|current post-close/);
});
test('fixed recovery downloader keeps redirect:error and30s timeout, one admission, no alternate request or nested retry',async()=>{
 const url=RECOVERY_DOCUMENTS[1].url;let calls=0,admissions=0;
 const cache={get:async()=>null,admit:async()=>{admissions++;return true;},put:async()=>assert.fail('3xx cannot populate cache')};
 await assert.rejects(()=>downloadNgxPdf(url,async(u,options)=>{calls++;assert.equal(u,url);assert.equal(options.redirect,'error');assert.ok(options.signal);return new Response('',{status:302,headers:{Location:'https://other.test/alternate'}});},undefined,cache),/302/);
 assert.equal(calls,1);assert.equal(admissions,1);
 await assert.rejects(()=>recoveryPdfFetch(url+'?x=1',{},async()=>assert.fail('unauthorized URL must never fetch')),/not authorized/);
});
test('wrong200media cannot enter cache; source304 needs a valid conditional cached body',async()=>{
 const url=RECOVERY_DOCUMENTS[1].url;
 await assert.rejects(()=>recoveryPdfFetch(url,{},async()=>new Response('%PDF-synthetic',{headers:{'Content-Type':'text/html'}})),/invalid_document/);
 const cache={get:async()=>null,admit:async()=>true,put:async()=>assert.fail('bad304 cannot write')};
 await assert.rejects(()=>downloadNgxPdf(url,async()=>new Response(null,{status:304}),undefined,cache),/304 without valid cached/);
 let writes=0;const bytes=new TextEncoder().encode('%PDF-synthetic');
 const good={get:async()=>({body:bytes,etag:'"synthetic"'}),admit:async()=>true,put:async()=>{writes++;}};
 assert.deepEqual(await downloadNgxPdf(url,async(_u,o)=>{assert.equal(o.headers['If-None-Match'],'"synthetic"');return new Response(null,{status:304});},undefined,good),bytes);assert.equal(writes,1);
});
