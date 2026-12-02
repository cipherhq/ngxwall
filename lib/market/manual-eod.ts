import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { importOfficialEod } from './official';
import { officialSummaryUrl } from './official-parser.mjs';
import { watDate } from './validation.mjs';
import { emitAlert } from '@/lib/alerts';
import {ngxFailureDiagnostic,ngxFailureStage} from './failure-diagnostic.mjs';

export const MANUAL_TRADE_DATE = '2026-11-27';
export const MANUAL_EXECUTION_DATE = '2026-11-29';

export function manualImportWindowOpen(now = new Date()): boolean {
  return watDate(now) === MANUAL_EXECUTION_DATE;
}

/** The owner-authorized exception is fixed; callers cannot supply dates or
 * source parameters. The same atomic claims and adapter enforce its budget. */
export async function runAuthorizedManualEod(now = new Date()): Promise<{status:number;count?:number;mutualFundsSkipped?:number}> {
  if (!manualImportWindowOpen(now)) return {status:410};
  const db = adminClient();
  // The no-argument database RPC rechecks its own WAT clock atomically with
  // the fixed-date ledger claim, clipping lease expiry to the exception end.
  const claim = await db.rpc('market_claim_manual_eod');
  if (claim.error) return {status:503};
  const row=Array.isArray(claim.data) && claim.data.length===1 ? claim.data[0] : null;
  if (!row || !['16:30','17:00','18:00'].includes(row.slot) || typeof row.token !== 'string') return {status:409};
  const {slot,token}=row;
  try {
    const result = await importOfficialEod(MANUAL_TRADE_DATE,slot,token,true);
    if (result === 'no_session' || result.tradeDate !== MANUAL_TRADE_DATE) throw new Error('Requested trade date not established');
    return {status:200,count:result.count,mutualFundsSkipped:result.mutualFundsSkipped};
  } catch (error) {
    const d=ngxFailureDiagnostic(error);
    const recorded = await db.rpc('market_finish_scheduler_slot_diagnosed',{p_trade_date:MANUAL_TRADE_DATE,p_slot:slot,p_token:token,p_source_url:officialSummaryUrl(MANUAL_TRADE_DATE),p_stage:ngxFailureStage(error),p_reason:d.httpStatus===null?d.category:`${d.category} ${d.httpStatus}`});
    if (recorded.error || recorded.data !== true) console.error('Manual NGX import failure status unavailable');
    await emitAlert({kind:'price_import_failed',detail:'The authorized manual NGX price import failed.'});
    return {status:503};
  }
}
