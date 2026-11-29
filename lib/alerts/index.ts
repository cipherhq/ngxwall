import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { requireOwner, requireUser } from '@/lib/auth/session';

export type AlertKind = 'price_import_failed' | 'llm_cap' | 'auth_anomaly' | 'job_failed' | 'protection_unavailable';
export type AlertEvent = { kind: AlertKind; detail: string };
export type StoredAlert = AlertEvent & { id: string; created_at: string; acknowledged_at: string | null };
export interface AlertSink { send(event: AlertEvent): Promise<boolean> }

const allowed = new Set<AlertKind>(['price_import_failed', 'llm_cap', 'auth_anomaly', 'job_failed', 'protection_unavailable']);

/** Never include credentials, raw request headers or personal data in details. */
export const inAppAlertSink: AlertSink = {
  async send(event) {
    if (!allowed.has(event.kind) || typeof event.detail !== 'string' || !event.detail.trim() || event.detail.length > 500) {
      console.error('Operational alert rejected'); return false;
    }
    try {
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
    const { data, error } = await adminClient().from('app_operational_alerts').select('id,kind,detail,created_at,acknowledged_at').order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return data as StoredAlert[];
  } catch { console.error('Operational alerts unavailable'); return null; }
}

/** Members learn only whether an operational event exists; no detail is read. */
export async function hasOperationalAlert(): Promise<boolean | null> {
  await requireUser();
  try {
    const { data, error } = await adminClient().from('app_operational_alerts').select('id').is('acknowledged_at',null).limit(1);
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  } catch { console.error('Operational alert status unavailable'); return null; }
}
