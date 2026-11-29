const USER_AGENT='ngxwall-research/1.0 (+https://ngxwall.vercel.app; info@cipherhq.com)';
const MAX_PDF_BYTES=15_000_000;
/** Fixed-origin retrieval; bounded exponential retries. The database caches
 * successful imports; this request never trusts stale HTTP intermediary data. */
export async function downloadNgxPdf(url,fetcher=fetch,delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  if (typeof url!=='string' || !/^https:\/\/doclib[.]ngxgroup[.]com\/DownloadsContent\/(?:DAILY%20SUMMARY%20FOR|SHARES%20OUTSTANDING%20FOR)%20\d{2}-\d{2}-\d{4}[.]pdf$/.test(url)) throw new Error('Invalid NGX URL');
  let lastError;
  for (let attempt=0;attempt<3;attempt++) {
    try {
      const response=await fetcher(url,{headers:{'User-Agent':USER_AGENT,Accept:'application/pdf'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
      if (!response.ok || !response.body) throw new Error(`NGX response ${response.status}`);
      const length=Number(response.headers.get('content-length') || '0');
      if (!Number.isFinite(length) || length>MAX_PDF_BYTES) throw new Error('NGX report too large');
      const reader=response.body.getReader(); const chunks=[]; let total=0;
      try {
        while (true) { const {done,value}=await reader.read(); if(done) break; total+=value.length; if(total>MAX_PDF_BYTES) throw new Error('NGX report too large'); chunks.push(value); }
      } finally { reader.releaseLock(); }
      const bytes=new Uint8Array(total); let offset=0;
      for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
      if (new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-') throw new Error('Invalid NGX PDF');
      return bytes;
    } catch(error) { lastError=error; if(attempt<2) await delay(1000 * (2**attempt)); }
  }
  throw lastError;
}
