import test from'node:test';import assert from'node:assert/strict';
import{downloadNgxPdf}from'../lib/market/download.mjs';
import{annotateNgxFailure,ngxFailureDiagnostic,annotateNgxTransportFailure}from'../lib/market/failure-diagnostic.mjs';
const url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2001-12-2026.pdf',pdf=new TextEncoder().encode('%PDF-synthetic only');
const cache=()=>({get:async()=>null,admit:async()=>true,put:async()=>{}});
async function caught(work){try{await work();assert.fail('Expected rejection');}catch(error){return error;}}
test('only actual downloader source responses carry bounded integer status; old Stop/cooldown codes and one outbound remain exact',async()=>{
 for(const status of[404,401,403,429,500]){let calls=0;const error=await caught(()=>downloadNgxPdf(url,async()=>{calls++;return new Response('SYNTHETIC_PRIVATE_BODY',{status,headers:{'Retry-After':'120','X-Private':'SYNTHETIC_PRIVATE_HEADER'}});},undefined,cache()));assert.equal(calls,1);assert.deepEqual(ngxFailureDiagnostic(error),{category:'source_http',httpStatus:status});if([401,403].includes(status))assert.equal(error.code,'ngx_source_denied');if(status===429){assert.equal(error.code,'ngx_source_throttled');assert.equal(error.retryAfterSeconds,120);}assert.doesNotMatch(JSON.stringify(ngxFailureDiagnostic(error)),/PRIVATE|response|Retry|http:/);}
 for(const forged of[{status:404,httpStatus:500,code:'ngx_source_denied',name:'AbortError',message:'SYNTHETIC_SECRET'},Object.assign(Error('SYNTHETIC_SECRET'),{status:404,code:'ECONNRESET'})])assert.deepEqual(ngxFailureDiagnostic(forged),{category:'unknown',httpStatus:null});
});
test('timeout/abort/transport and primitive/hostile unknown preserve original thrown identity with no property reflection',async()=>{
 for(const [error,category]of[[new DOMException('SYNTHETIC_SECRET','AbortError'),'timeout_abort'],[new DOMException('SYNTHETIC_SECRET','TimeoutError'),'timeout_abort'],[new TypeError('SYNTHETIC_SECRET'),'transport'],['SYNTHETIC_SECRET','unknown'],[null,'unknown']]){let calls=0;const thrown=await caught(()=>downloadNgxPdf(url,async()=>{calls++;throw error;},undefined,cache()));assert.equal(thrown,error);assert.equal(calls,1);assert.deepEqual(ngxFailureDiagnostic(thrown),{category,httpStatus:null});}
 const hostile={};for(const key of['code','name','message','status','category','stack'])Object.defineProperty(hostile,key,{get(){throw Error('SYNTHETIC_SECRET_GETTER');}});const revoked=Proxy.revocable({},{});revoked.revoke();for(const error of[hostile,revoked.proxy]){assert.doesNotThrow(()=>ngxFailureDiagnostic(error));assert.doesNotThrow(()=>annotateNgxTransportFailure(error,new AbortController().signal));assert.deepEqual(ngxFailureDiagnostic(error),{category:'unknown',httpStatus:null});}
 const e=Error('not echoed'),controller=new AbortController();controller.abort();assert.equal(annotateNgxTransportFailure(e,controller.signal),e);assert.deepEqual(ngxFailureDiagnostic(e),{category:'timeout_abort',httpStatus:null});
});
test('admission/cache/body/persistence boundaries classify without hidden retry or altered cache success',async()=>{
 for(const mode of['admit','cache_read','cache_304','invalid_pdf','oversize','persist']){let calls=0,puts=0;const c=cache(),original=Error('SYNTHETIC_PRIVATE_FAILURE');if(mode==='admit')c.admit=async()=>false;if(mode==='cache_read')c.get=async()=>{throw original;};if(mode==='persist')c.put=async()=>{puts++;throw original;};const error=await caught(()=>downloadNgxPdf(url,async()=>{calls++;return mode==='cache_304'?new Response(null,{status:304}):new Response(mode==='invalid_pdf'?'bad body':pdf,{headers:mode==='oversize'?{'content-length':'15000001'}:{}});},undefined,c));const expected={admit:'admission',cache_read:'cache',cache_304:'cache',invalid_pdf:'pdf_invalid_or_size',oversize:'pdf_invalid_or_size',persist:'persistence'}[mode];assert.deepEqual(ngxFailureDiagnostic(error),{category:expected,httpStatus:null});assert.equal(calls,['admit','cache_read'].includes(mode)?0:1);if(['persist','cache_read'].includes(mode))assert.equal(error,original);assert.ok(puts<=1);}
 const c=cache();let calls=0;c.get=async()=>({body:pdf,etag:'"synthetic"',lastModified:null});c.put=async(_,entry)=>assert.equal(entry.body,pdf);const body=await downloadNgxPdf(url,async()=>{calls++;return new Response(null,{status:304});},undefined,c);assert.equal(body,pdf);assert.equal(calls,1);
 for(const invalid of[NaN,Infinity,99,600,404.1,'404',{},null])assert.equal(ngxFailureDiagnostic(annotateNgxFailure(Error('private'),'source_http',invalid)).httpStatus,null);
});

test('failure stage remains attached to the same error without exposing its contents', async()=>{
 const {annotateNgxStage,ngxFailureStage}=await import('../lib/market/failure-diagnostic.mjs');
 const err=new Error('private source data');
 annotateNgxFailure(err,'source_http',404);
 assert.equal(annotateNgxStage(err,'summary_download'),err);
 assert.equal(ngxFailureStage(err),'summary_download');
 assert.deepEqual(ngxFailureDiagnostic(err),{category:'source_http',httpStatus:404});
 assert.equal(ngxFailureStage(new Error('other')),'unknown');
});
