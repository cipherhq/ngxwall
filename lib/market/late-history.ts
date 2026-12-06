import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {resumeHistoryBackfill} from './history-backfill';
import {runPublicationCheck} from './publication-runner';
import {watDate} from './validation.mjs';

/** One existing, bounded history step per trusted late-recovery tick. */
export async function runLateHistory():Promise<void> {
 const db=adminClient();
 const day=await db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',watDate()).maybeSingle();
 if(day.error||!day.data||typeof day.data.is_trading_day!=='boolean')throw Error('Late NGX calendar unavailable');
 // A successful index request consumes the shared start clock; defer the
 // existing history step to the next scheduled tick instead of racing it.
 if(!day.data.is_trading_day&&await runPublicationCheck())return;
 const registered=await db.rpc('market_register_late_history');
 if(registered.error)throw Error('Late NGX registration unavailable');
 const pending=await db.from('market_history_targets').select('trade_date')
  .is('run_id',null).in('status',['pending','running']).limit(1);
 if(pending.error)throw Error('Late NGX progress unavailable');
 if(pending.data?.length)await resumeHistoryBackfill({lateOnly:true});
}
