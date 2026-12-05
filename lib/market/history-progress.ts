import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { validateHistoryProgress,type HistoryProgress } from './history-coordinator.mjs';

/** Owner-only callers authorize before this private, read-only projection. */
export async function historyOwnerProgress():Promise<HistoryProgress> {
 const db=adminClient();
 const [run,targets,collection]=await Promise.all([
  db.from('market_history_run').select('id').maybeSingle(),
  db.from('market_history_targets').select('status,due_at,expires_at').not('run_id','is',null).order('trade_date'),
  db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle(),
 ]);
 if(run.error || targets.error || collection.error || !run.data || !collection.data || !targets.data) throw new Error('History progress unavailable');
 const rows=targets.data;
 const first=rows.find(x=>x.status==='pending' || x.status==='running');
 return validateHistoryProgress({
  runId:run.data.id,total:rows.length,done:rows.filter(x=>x.status==='loaded' || x.status==='skipped').length,
  missing:rows.filter(x=>x.status==='missing').length,pending:rows.filter(x=>x.status==='pending' || x.status==='running').length,
  collectionEnabled:collection.data.enabled,
  nextDueAt:first ? (first.status==='running' ? first.expires_at : first.due_at) : null,
 });
}
