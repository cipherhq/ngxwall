import {annotateNgxFailure,observeNgxFailure,annotateNgxTransportFailure} from './failure-diagnostic.mjs';
const USER_AGENT='ngxwall-research/1.0 (+https://ngxwall.vercel.app; info@cipherhq.com)';
const MAX_PDF_BYTES=15_000_000;
/** Fixed-origin retrieval, with conditional requests against a durable cache.
 * A cached body is returned only after the source confirms it with HTTP 304. */
export async function downloadNgxPdf(url,fetcher=fetch,_delay,cache) {
  if (typeof url!=='string' || !/^https:\/\/doclib[.]ngxgroup[.]com\/DownloadsContent\/(?:DAILY%20SUMMARY%20FOR|SHARES%20OUTSTANDING%20FOR|COVERPAGE%20FOR)%20\d{2}-\d{2}-\d{4}[.]pdf$/.test(url)) throw annotateNgxFailure(new Error('Invalid NGX URL'),'admission');
  const validBody=body=>body instanceof Uint8Array && body.length>=5 && body.length<=MAX_PDF_BYTES && new TextDecoder().decode(body.subarray(0,5))==='%PDF-';
  const safeHeader=(v,max)=>typeof v==='string' && v.length>0 && v.length<=max && !/[\r\n]/.test(v) ? v : null;
    // Retries are the two later scheduled slots, not hidden HTTP retries.
      const cached=cache ? await observeNgxFailure('cache',()=>cache.get(url)) : null;
      const bodyValid=validBody(cached?.body);
      const etag=bodyValid ? safeHeader(cached.etag,512) : null;
      const modified=bodyValid ? safeHeader(cached.lastModified,128) : null;
      const headers={'User-Agent':USER_AGENT,Accept:'application/pdf'};
      if (etag) headers['If-None-Match']=etag;
      else if (modified) headers['If-Modified-Since']=modified;
      const controller=new AbortController();
      const options={headers,cache:'no-store',redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])};
      try {
      await observeNgxFailure('admission',async()=>{if (!cache || typeof cache.admit!=='function' || !await cache.admit(url)) throw new Error('NGX request not admitted');});
      let response;try{response=await fetcher(url,options);}catch(error){throw annotateNgxTransportFailure(error,options.signal);}
      if (response.status===304) {
        // Unsolicited 304 or damaged/missing body cannot prove freshness.
        if (!bodyValid || (!etag && !modified)) throw annotateNgxFailure(new Error('NGX 304 without valid cached document'),'cache');
        // Conditional confirmation is also a successful source request.
        // Persist its exact bytes/checkpoint before returning to a parser.
        await observeNgxFailure('persistence',()=>cache.put(url,{body:cached.body,etag,lastModified:modified}));
        return cached.body;
      }
      if (!response.ok || !response.body) {
        if(response.body) await response.body.cancel();
        const error=new Error(`NGX response ${response.status}`);
        if(response.status===401 || response.status===403) error.code='ngx_source_denied';
        if(response.status===429) {
          const raw=response.headers.get('retry-after');
          const seconds=raw && /^\d+$/.test(raw) ? Number(raw) : raw ? Math.ceil((Date.parse(raw)-Date.now())/1000) : 60;
          if(!Number.isSafeInteger(seconds) || seconds>604800) error.code='ngx_source_denied';
          else {error.code='ngx_source_throttled';error.retryAfterSeconds=Math.max(1,seconds);}
        }
        throw annotateNgxFailure(error,'source_http',response.status);
      }
      const length=Number(response.headers.get('content-length') || '0');
      if (!Number.isFinite(length) || length>MAX_PDF_BYTES) throw annotateNgxFailure(new Error('NGX report too large'),'pdf_invalid_or_size');
      const reader=response.body.getReader(); const chunks=[]; let total=0;
      try {
        while (true) { const {done,value}=await reader.read(); if(done) break; total+=value.length; if(total>MAX_PDF_BYTES) throw annotateNgxFailure(new Error('NGX report too large'),'pdf_invalid_or_size'); chunks.push(value); }
      } catch(error) { await reader.cancel().catch(()=>{}); throw annotateNgxTransportFailure(error,options.signal); }
      finally { reader.releaseLock(); }
      const bytes=new Uint8Array(total); let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
      if (!validBody(bytes)) throw annotateNgxFailure(new Error('Invalid NGX PDF'),'pdf_invalid_or_size');
      if (cache) await observeNgxFailure('persistence',()=>cache.put(url,{body:bytes,etag:safeHeader(response.headers.get('etag'),512),lastModified:safeHeader(response.headers.get('last-modified'),128)}));
      return bytes;
      } finally { controller.abort(); }
}
