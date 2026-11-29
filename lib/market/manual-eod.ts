import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { importOfficialEod } from './official';
import { officialSummaryUrl } from './official-parser.mjs';
import { watDate } from './validation.mjs';
import { emitAlert } from '@/lib/alerts';

export const MANUAL_TRADE_DATE = '2026-11-27';
export const MANUAL_EXECUTION_DATE = '2026-11-29';
const slots = ['16:30', '17:00', '18:00'] as const;

export function manualImportWindowOpen(now = new Date()): boolean {
  return watDate(now) === MANUAL_EXECUTION_DATE;
}

/** The owner-authorized exception is fixed; callers cannot supply dates or
 * source parameters. The same atomic claims and adapter enforce its budget. */
export async function runAuthorizedManualEod(now = new Date()): Promise<{status:number;count?:number}> {
  if (!manualImportWindowOpen(now)) return {status:410};
  const db = adminClient();
  const [calendar,ledger] = await Promise.all([
    db.from('market_calendar').select('calendar_date,is_trading_day').eq('market','NGX').gte('calendar_date',MANUAL_TRADE_DATE).lte('calendar_date',MANUAL_EXECUTION_DATE).order('calendar_date'),
    db.from('market_scheduler_claims').select('slot,status,attempt_count,lease_expires_at').eq('market','NGX').eq('trade_date',MANUAL_TRADE_DATE),
  ]);
  if (calendar.error || ledger.error || !Array.isArray(calendar.data) || !Array.isArray(ledger.data)) return {status:503};
  const days = calendar.data;
  if (days.length !== 3 || days[0]?.calendar_date !== MANUAL_TRADE_DATE || days[0]?.is_trading_day !== true || days.some((day,index)=>day.calendar_date !== ['2026-11-27','2026-11-28','2026-11-29'][index] || (index>0 && day.is_trading_day !== false))) return {status:409};
  if (ledger.data.some(row=>row.status==='success' || (row.status==='running' && Date.parse(row.lease_expires_at)>now.getTime())) || ledger.data.reduce((sum,row)=>sum+Number(row.attempt_count),0)>=3) return {status:409};
  const slot = slots.find(candidate=>!ledger.data.some(row=>row.slot===candidate));
  if (!slot) return {status:409};
  const claim = await db.rpc('market_claim_scheduler_slot',{p_trade_date:MANUAL_TRADE_DATE,p_slot:slot});
  if (claim.error) return {status:503};
  if (typeof claim.data !== 'string' || !claim.data) return {status:409};
  try {
    const count = await importOfficialEod(MANUAL_TRADE_DATE,slot,claim.data);
    if (typeof count !== 'number') throw new Error('Requested trade date not established');
    return {status:200,count};
  } catch {
    const recorded = await db.rpc('market_finish_scheduler_slot',{p_trade_date:MANUAL_TRADE_DATE,p_slot:slot,p_token:claim.data,p_status:'failed',p_source_url:officialSummaryUrl(MANUAL_TRADE_DATE)});
    if (recorded.error || recorded.data !== true) console.error('Manual NGX import failure status unavailable');
    await emitAlert({kind:'price_import_failed',detail:'The authorized manual NGX price import failed.'});
    return {status:503};
  }
}
