import 'server-only';
import {ensureNgxPolicy} from './ngx-policy';
import { adminClient } from '@/lib/auth/supabase';

/** Stops drain admitted work. A permit abandoned by a terminated Vercel
 * invocation is ignored after the owner-approved lease-start + 90s bound. */
export async function withNgxRequestPermit<T>(date:string,slot:string,leaseToken:string,work:(token:string)=>Promise<T>,phaseDeadlineAt?:number):Promise<T> {
  if(phaseDeadlineAt!==undefined&&Date.now()+30000>=phaseDeadlineAt)throw new Error('NGX request not admitted');
  const policy=await ensureNgxPolicy(phaseDeadlineAt===undefined&&!(date==='2026-12-01'&&slot==='dec1-recovery'&&Date.now()>=Date.parse('2026-12-01T22:25:00Z')&&Date.now()<Date.parse('2026-12-01T22:59:30Z')));
  if(phaseDeadlineAt!==undefined&&Date.now()+30000>=phaseDeadlineAt)throw new Error('NGX request not admitted');
  if(!policy.ready)throw new Error('NGX policy unavailable');
  if(policy.refreshed)throw new Error('NGX request not admitted');
  const db=adminClient();
  const started=await db.rpc('market_begin_ngx_request',{p_trade_date:date,p_slot:slot,p_lease_token:leaseToken});
  if(started.error || typeof started.data!=='string') throw new Error('NGX collection is disabled or unavailable');
  try { return await work(started.data); }
  catch(error) {await recordNgxSourceResponse(error,started.data);throw error;}
  finally {
    const ended=await db.rpc('market_end_ngx_request',{p_token:started.data});
    if(ended.error || ended.data!==true) throw new Error('NGX request permit release failed');
  }
}

/** A denied source stops the shared gate. A throttled response durably blocks
 * both daily and historical admissions for the source's bounded Retry-After. */
export async function recordNgxSourceResponse(error:unknown,token:string):Promise<void> {
 const failure=error as {code?:string;retryAfterSeconds?:number};
 if(failure?.code==='ngx_source_denied') {
  const result=await adminClient().rpc('market_set_ngx_collection',{p_enabled:false});
  if(result.error || !['draining','stopped'].includes(result.data)) throw new Error('NGX stop could not be saved');
 } else if(failure?.code==='ngx_source_throttled') {
  const result=await adminClient().rpc('market_ngx_throttle',{p_token:token,p_seconds:failure.retryAfterSeconds});
  if(result.error || result.data!==true) throw new Error('NGX source throttle could not be saved');
 }
}
