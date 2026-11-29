import { isSchedulerAuthorized } from './scheduler-auth.mjs';
import { eodSlot } from './schedule.mjs';
/** Network and persistence supplied by the server-only route. A public request
 * never supplies a date, URL, calendar status, or executable function. */
export async function runScheduledImport({authorization,secret,now,calendarLookup,claim,run,complete}) {
  if (!isSchedulerAuthorized(authorization,secret)) return 401;
  const possible=eodSlot(now,true);
  if (!possible) return 204;
  let trading;
  try { trading=await calendarLookup(possible.date); } catch { return 503; }
  if (trading === null || trading === undefined) return 503;
  if (trading !== true) return 204;
  let result;
  try { result=await claim(possible); } catch { return 503; }
  if (result === 'duplicate') return 204;
  if (result !== 'claimed') return 503;
  try {
    await run(possible.date);
    await complete(possible,'success');
    return 204;
  } catch {
    try { await complete(possible,'failed'); } catch { /* Retry at the next scheduled slot. */ }
    return 503;
  }
}
