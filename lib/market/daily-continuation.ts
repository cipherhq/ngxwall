import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {NgxDeferredError} from './official';
import {importDailyBundle} from '@/lib/market-strip/ngx-bundle';
import {emitAlert} from '@/lib/alerts';
import {officialSummaryUrl} from './official-parser.mjs';

/** Trusted dispatch may resume due daily work without consuming another slot.
 * Database time and rotating fences ensure the original invocation has ended. */
export async function resumeDailyNgx():Promise<boolean> {
 const db=adminClient();
 const claim=await db.rpc('market_claim_daily_continuation');
 if(claim.error) throw new Error('Daily continuation unavailable');
 const row=Array.isArray(claim.data)?claim.data[0]:null;
 if(!row) return false;
 try {
  const result=await importDailyBundle(row.trade_date,row.slot,row.token);
  if(result==='no_session') {
   const done=await db.rpc('market_finish_scheduler_slot',{p_trade_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_status:'no_session',p_source_url:officialSummaryUrl(row.trade_date)});
   if(done.error || done.data!==true) throw new Error('Daily completion rejected');
  }
 } catch(error) {
  if(error instanceof NgxDeferredError) return true;
  const done=await db.rpc('market_finish_scheduler_slot',{p_trade_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_status:'failed',p_source_url:officialSummaryUrl(row.trade_date)});
  if(done.error || done.data!==true) throw new Error('Daily completion unavailable');
  await emitAlert({kind:'price_import_failed',detail:'The latest NGX price import failed.'});
 }
 return true;
}
