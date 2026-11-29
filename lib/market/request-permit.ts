import 'server-only';
import { adminClient } from '@/lib/auth/supabase';

/** A stop remains draining until the entire outbound request and its cache
 * write finish. A failed release leaves the stop pending, never falsely safe. */
export async function withNgxRequestPermit<T>(work:(token:string)=>Promise<T>):Promise<T> {
  const db=adminClient();
  const started=await db.rpc('market_begin_ngx_request');
  if(started.error || typeof started.data!=='string') throw new Error('NGX collection is disabled or unavailable');
  try { return await work(started.data); }
  finally {
    const ended=await db.rpc('market_end_ngx_request',{p_token:started.data});
    if(ended.error || ended.data!==true) throw new Error('NGX request permit release failed');
  }
}
