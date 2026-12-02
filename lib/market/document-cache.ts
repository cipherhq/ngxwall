import 'server-only';
import {authorizeNgxUrl} from './ngx-policy';
import { adminClient } from '@/lib/auth/supabase';
import { createHash } from 'node:crypto';
import type { NgxDocument, NgxDocumentCache } from './download.mjs';
import { officialSharesUrl } from './official-parser.mjs';

// Service-only, exact-URL cache. HTTP 304 is still required before reuse.
export const documentCacheReader = {
  async get(url:string) {
    const { data, error } = await adminClient().from('market_document_cache').select('body_base64,body_sha256,etag,last_modified').eq('source_url',url).maybeSingle();
    if (error) throw new Error('Document cache unavailable');
    if (!data) return null;
    if (typeof data.body_base64 !== 'string' || data.body_base64.length > 20_000_000 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.body_base64)) throw new Error('Invalid cached document');
    const body = new Uint8Array(Buffer.from(data.body_base64,'base64'));
    if (createHash('sha256').update(body).digest('hex') !== data.body_sha256) throw new Error('Invalid cached document');
    return { body, etag:data.etag, lastModified:data.last_modified };
  },
};

export function documentCacheForPermit(token:string,phaseDeadlineAt?:number):NgxDocumentCache {
  return { ...documentCacheReader, async admit(url:string) {
    if(phaseDeadlineAt!==undefined&&Date.now()+30000>=phaseDeadlineAt)return false;
    if(!await authorizeNgxUrl(token,url))return false;
    if(phaseDeadlineAt!==undefined&&Date.now()+30000>=phaseDeadlineAt)return false;
    const {data,error} = await adminClient().rpc('market_admit_ngx_document',{p_token:token,p_url:url});
    return !error && data===token;
  }, async put(url:string,entry:NgxDocument) {
    const {error} = await adminClient().rpc('market_put_ngx_document',{p_token:token,p_url:url,p_body:Buffer.from(entry.body).toString('base64'),p_sha256:createHash('sha256').update(entry.body).digest('hex'),p_etag:entry.etag,p_last_modified:entry.lastModified});
    if (error) throw new Error('Document cache unavailable');
  } };
}

/** Most recent exact-date shares report at most seven days old. Each cached
 * entry is hash checked; the caller re-parses its full PDF before use. */
export async function getRecentSharesReport(date:string):Promise<{body:Uint8Array;reportDate:string}|null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid report date');
  const day=new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0,10)!==date) throw new Error('Invalid report date');
  for (let age=0;age<=7;age++) {
    const d=new Date(day.getTime()-age*86_400_000).toISOString().slice(0,10);
    const entry=await documentCacheReader.get(officialSharesUrl(d));
    if (entry) {
      if (entry.body.length<5 || new TextDecoder().decode(entry.body.subarray(0,5))!=='%PDF-') throw new Error('Invalid cached document');
      return {body:entry.body,reportDate:d};
    }
  }
  return null;
}
