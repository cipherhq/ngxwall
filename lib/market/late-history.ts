import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {resumeHistoryBackfill} from './history-backfill';

/** One existing, bounded history step per trusted late-recovery tick. */
export async function runLateHistory():Promise<void> {
 const db=adminClient();
 const registered=await db.rpc('market_register_late_history');
 if(registered.error)throw Error('Late NGX registration unavailable');
 const pending=await db.from('market_history_targets').select('trade_date')
  .is('run_id',null).in('status',['pending','running']).limit(1);
 if(pending.error)throw Error('Late NGX progress unavailable');
 if(pending.data?.length)await resumeHistoryBackfill({lateOnly:true});
}
