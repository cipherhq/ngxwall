import 'server-only';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';

/** Opportunistic checks need an owner visit; do not claim independent monitoring. */
export async function detectMissedRuns():Promise<void> {
  await requireOwner();
  try {
    const {error}=await adminClient().rpc('market_detect_missed_runs');
    if(error) console.error('Missed price-job detection unavailable');
  } catch { console.error('Missed price-job detection unavailable'); }
}
