import { isSchedulerAuthorized } from './scheduler-auth.mjs';
import { eodSlot } from './schedule.mjs';
/** The claim token is verified again atomically by every database writer. */
export async function runScheduledImport({authorization,secret,now,calendarLookup,claim,run,complete}) {
  if (!isSchedulerAuthorized(authorization,secret)) return 401;
  const possible=eodSlot(now,true);
  // A trusted but unreasonably late invocation must be visible as failure,
  // not silently reported as a successful run.
  if (!possible) return 503;
  let result;
  try { result=await claim(possible); } catch { return 503; }
  if (result === null) return 204;
  if (typeof result !== 'string' || !result) return 503;
  try {
    const trading=await calendarLookup(possible.date);
    if (trading === null || trading === undefined) throw new Error('Calendar unavailable');
    if (!trading) {
      if (!await complete(possible,result,'no_session')) return 503;
      return 204;
    }
    // run atomically writes both prices and success, fenced by this token.
    const outcome=await run(possible.date,possible.slot,result);
    if (outcome==='no_session' && !await complete(possible,result,'no_session')) return 503;
    return 204;
  } catch (error) {
    if(error?.code==='ngx_deferred') return 204;
    try { await complete(possible,result,'failed'); } catch { /* A later slot reclaims the expired lease. */ }
    return 503;
  }
}
