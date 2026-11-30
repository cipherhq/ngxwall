import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {createHash} from 'node:crypto';
import {officialSharesUrl,officialSummaryUrl} from './official-parser.mjs';

export type DailyDocument='summary'|'shares'|'coverpage';
export type LoadedDailyDocument={body:Uint8Array;sha:string;sourceUrl:string};
function documentUrl(date:string,document:DailyDocument):string {
 const summary=officialSummaryUrl(date); // Strict real-date validation.
 if(document==='summary')return summary;
 if(document==='shares')return officialSharesUrl(date);
 if(document==='coverpage')return `https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20${date.slice(8)}-${date.slice(5,7)}-${date.slice(0,4)}.pdf`;
 throw Error('Invalid daily document');
}
/** Reuse only an actual successful download recorded durably by its writer.
 * This performs no request/admission and never treats a failed parse as valid. */
export async function loadDailyDocument(date:string,document:DailyDocument):Promise<LoadedDailyDocument|null> {
 const sourceUrl=documentUrl(date,document),db=adminClient();
 const ledger=await db.from('market_daily_documents').select('source_url,body_sha256,status').eq('trade_date',date).eq('document',document).maybeSingle();
 if(ledger.error)throw Error('Daily document state unavailable');
 if(!ledger.data||['failed','awaiting_session'].includes(ledger.data.status))return null;
 if(!['downloaded','validated'].includes(ledger.data.status)||ledger.data.source_url!==sourceUrl||!/^[a-f0-9]{64}$/.test(ledger.data.body_sha256))throw Error('Invalid daily document evidence');
 const cached=await db.from('market_document_cache').select('body_base64,body_sha256').eq('source_url',sourceUrl).maybeSingle();
 if(cached.error||!cached.data||cached.data.body_sha256!==ledger.data.body_sha256||typeof cached.data.body_base64!=='string'||cached.data.body_base64.length>20_000_000||! /^[A-Za-z0-9+/]*={0,2}$/.test(cached.data.body_base64))throw Error('Daily document cache unavailable');
 const body=new Uint8Array(Buffer.from(cached.data.body_base64,'base64'));
 if(body.length<5||body.length>15_000_000||Buffer.from(body.subarray(0,5)).toString('ascii')!=='%PDF-'||createHash('sha256').update(body).digest('hex')!==ledger.data.body_sha256)throw Error('Daily document cache invalid');
 return {body,sha:ledger.data.body_sha256,sourceUrl};
}
export async function markDailyDocument(date:string,slot:string,token:string,document:DailyDocument,status:'validated'|'failed'|'awaiting_session'):Promise<void> {
 documentUrl(date,document);
 if(status!=='validated'&&status!=='failed'&&status!=='awaiting_session')throw Error('Invalid daily document status');
 const result=await adminClient().rpc('market_mark_daily_document',{p_date:date,p_slot:slot,p_token:token,p_document:document,p_status:status});
 if(result.error||result.data!==true)throw Error('Daily document validation fence rejected');
}
