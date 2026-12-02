import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { requireOwner, requireUser } from '@/lib/auth/session';

export type AlertKind = 'price_import_failed' | 'llm_cap' | 'auth_anomaly' | 'job_failed' | 'protection_unavailable';
export type AlertEvent = { kind: AlertKind; detail: string; dedupeKey?:string };
export type StoredAlert = AlertEvent & { id: string; created_at: string; acknowledged_at: string | null; resolved_at?: string | null; paper_summary?: {job:string;counts:Record<string,number>;top_symbols:string[]} | null };
export interface AlertSink { send(event: AlertEvent): Promise<boolean> }

const allowed = new Set<AlertKind>(['price_import_failed', 'llm_cap', 'auth_anomaly', 'job_failed', 'protection_unavailable']);

/** Never include credentials, raw request headers or personal data in details. */
export const inAppAlertSink: AlertSink = {
  async send(event) {
    if (!allowed.has(event.kind) || typeof event.detail !== 'string' || !event.detail.trim() || event.detail.length > 500) {
      console.error('Operational alert rejected'); return false;
    }
    try {
      if(event.dedupeKey!==undefined){
        const key=typeof event.dedupeKey==='string'?event.dedupeKey.match(/^sector-classification:(\d{4}-\d{2}-\d{2}):([0-9a-f]{64}):ngx-official-sections-v1$/):null;
        if(event.kind!=='job_failed'||!key||!Number.isFinite(Date.parse(key[1]+'T00:00:00Z'))||new Date(key[1]+'T00:00:00Z').toISOString().slice(0,10)!==key[1]){console.error('Operational alert rejected');return false;}
        const {data,error}=await adminClient().rpc('market_record_sector_failure',{p_date:key[1],p_sha:key[2]});
        if(error||data!==true){console.error('Operational alert persistence failed');return false;}
        return true;
      }
      const { error } = await adminClient().from('app_operational_alerts').insert({ kind: event.kind, detail: event.detail.trim() });
      if (error) { console.error('Operational alert persistence failed'); return false; }
      return true;
    } catch { console.error('Operational alert persistence failed'); return false; }
  },
};

export async function emitAlert(event: AlertEvent): Promise<boolean> { return inAppAlertSink.send(event); }

/** Do not accept a caller-provided identity for an owner detail query. */
export async function getOwnerAlerts(): Promise<StoredAlert[] | null> {
  await requireOwner();
  try {
    const { data, error } = await adminClient().from('app_operational_alerts').select('id,kind,detail,created_at,acknowledged_at,resolved_at,paper_summary').order('resolved_at', { ascending: true, nullsFirst: true }).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data as StoredAlert[];
  } catch { console.error('Operational alerts unavailable'); return null; }
}

/** Members learn only whether an operational event exists; no detail is read. */
export async function hasOperationalAlert(): Promise<boolean | null> {
  await requireUser();
  try {
    const { data, error } = await adminClient().from('app_operational_alerts').select('id').is('acknowledged_at',null).is('resolved_at',null).limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  } catch { console.error('Operational alert status unavailable'); return null; }
}

/** Current Wall status; history remains unchanged in the owner Alerts list. */
export async function getWallOperationalAlert(): Promise<{active: boolean | null; detail: string | null}> {
  const user = await requireUser();
  try {
    const db = adminClient();
    const success = await db.from('market_import_runs').select('observed_at').eq('market','NGX').eq('status','success').order('observed_at',{ascending:false}).limit(1);
    if (success.error) throw success.error;
    const recoveredAt = success.data?.[0]?.observed_at;
    // Preserve the server's microseconds. Rounding to JS milliseconds could
    // falsely resolve a simultaneous failure. Invalid data proves no recovery.
    if (recoveredAt !== undefined && (typeof recoveredAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(recoveredAt) || !Number.isFinite(Date.parse(recoveredAt)))) throw new Error('Invalid import status');
    let query = db.from('app_operational_alerts').select(user.role === 'owner' ? 'id,detail' : 'id').is('acknowledged_at',null).is('resolved_at',null);
    if (recoveredAt) query = query.or(`kind.neq.price_import_failed,created_at.gte.${recoveredAt}`);
    const result = await query.order('created_at',{ascending:false}).limit(1);
    if (result.error) throw result.error;
    const rows = result.data as unknown as Array<{id:string;detail?:string}> | null;
    return {active:(rows?.length ?? 0)>0,detail:user.role === 'owner' ? rows?.[0]?.detail ?? null : null};
  } catch {
    console.error('Operational status unavailable');
    return {active:null,detail:null};
  }
}

export type TagReferenceReason='reference_unavailable'|'reference_incomplete'|'reference_ambiguous'|'reference_oversized'|'reference_changed';
/** Job-command interface only. No reader may open or resolve an episode. */
export async function recordTagReferenceReadiness(reason:TagReferenceReason|null,reference:unknown=null):Promise<boolean>{
 if(reason!==null&&!['reference_unavailable','reference_incomplete','reference_ambiguous','reference_oversized','reference_changed'].includes(reason))return false;
 try{const {data,error}=await adminClient().rpc('news_tag_reference_readiness',{p_reason:reason,p_reference:reference});if(error){console.error('Tag reference diagnostic unavailable');return false;}return data===true;}
 catch{console.error('Tag reference diagnostic unavailable');return false;}
}
