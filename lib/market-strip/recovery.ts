import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {extractOfficialPages,officialSummaryText} from '@/lib/market/official-document';
import {parseNgxCoverpage,officialCoverpageUrl} from './parsers.mjs';
import {createHash} from 'node:crypto';
/** Explicit offline owner processing. No source/job/metadata adapter belongs here. */
export async function recoverSavedIndices(actor:string):Promise<boolean>{
 const db=adminClient();
 const snapshot=await db.rpc('strip_ngx_recovery_snapshot',{p_actor:actor});
 if(snapshot.error||!Array.isArray(snapshot.data)||snapshot.data.length!==1)return false;
 const proof=snapshot.data[0] as {trade_date:string;request_id:string;source_url:string;body_sha256:string;source_revision:number};
 if(proof.source_url!==officialCoverpageUrl(proof.trade_date)||!/^[0-9a-f]{64}$/.test(proof.body_sha256))return false;
 const cached=await db.from('market_document_cache').select('body_base64,body_sha256').eq('source_url',proof.source_url).maybeSingle();
 if(cached.error||cached.data?.body_sha256!==proof.body_sha256||typeof cached.data.body_base64!=='string'||cached.data.body_base64.length>20_000_000||!/^[A-Za-z0-9+/]*={0,2}$/.test(cached.data.body_base64))return false;
 const body=new Uint8Array(Buffer.from(cached.data.body_base64,'base64'));
 if(body.length<5||body.length>15_000_000||createHash('sha256').update(body).digest('hex')!==proof.body_sha256)return false;
 const records=parseNgxCoverpage(officialSummaryText(await extractOfficialPages(body)),proof.trade_date);
 const saved=await db.rpc('strip_recover_ngx_bootstrap',{p_actor:actor,p_revision:proof.source_revision,p_request:proof.request_id,p_sha:proof.body_sha256,p_records:records});
 return !saved.error&&saved.data===true;
}
