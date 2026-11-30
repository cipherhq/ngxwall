import 'server-only';
import {createHash} from 'node:crypto';
import {adminClient} from '@/lib/auth/supabase';
import {documentCacheReader} from './document-cache';
import {extractOfficialPages,officialSummaryText} from './official-document';
import {officialSummaryUrl} from './official-parser.mjs';
import {parseOfficialSectorEvidence} from './official-sectors.mjs';
/** Explicit owner/job command only. Never called by a page/data read. No HTTP. */
export async function applyLatestCachedSectors():Promise<number>{
 const db=adminClient();
 const result=await db.from('market_verified_sessions').select('trade_date,source_url,body_sha256,row_count,identities').order('trade_date',{ascending:false}).limit(1).maybeSingle();
 if(result.error||!result.data)throw Error('Verified sector source unavailable');
 const v=result.data;
 if(v.source_url!==officialSummaryUrl(v.trade_date)||!Array.isArray(v.identities)||v.identities.length!==v.row_count||!/^[0-9a-f]{64}$/.test(v.body_sha256))throw Error('Invalid sector manifest');
 const cached=await documentCacheReader.get(v.source_url);
 if(!cached||createHash('sha256').update(cached.body).digest('hex')!==v.body_sha256)throw Error('Cached sector source changed');
 const names=new Map<string,Array<{symbol:string;sector:null}>>(),symbols=new Set<string>();
 for(const item of v.identities){
  if(!item||typeof item.name!=='string'||typeof item.symbol!=='string'||names.has(item.name)||symbols.has(item.symbol))throw Error('Ambiguous sector identity');
  names.set(item.name,[{symbol:item.symbol,sector:null}]);symbols.add(item.symbol);
 }
 const records=parseOfficialSectorEvidence(officialSummaryText(await extractOfficialPages(cached.body)),v.trade_date,names,symbols);
 const applied=await db.rpc('market_apply_sector_evidence',{p_date:v.trade_date,p_sha:v.body_sha256,p_records:records});
 if(applied.error||applied.data!==records.length)throw Error('Sector evidence rejected');
 return applied.data;
}
