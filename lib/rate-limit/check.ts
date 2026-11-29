import { createHmac } from 'node:crypto';
import type { Categories } from './policy.mjs';

export type LimitResult = { status: 'allowed' } | { status: 'limited'; retryAfter: number } | { status: 'unavailable' };

/** All state lives in Postgres, not per-instance process memory. */
export async function checkLimits(ip: string | null, userId: string | null, rules: Categories): Promise<LimitResult> {
  const secret = process.env.RATE_LIMIT_HASH_SECRET;
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!ip || !secret || secret.length < 32 || !url || !serviceKey || (rules.write && !userId)) return { status: 'unavailable' };
  const hash = (kind: string, value: string) => createHmac('sha256', secret).update(`${kind}:${value}`).digest('hex');
  try {
    const base = new URL(url);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return { status: 'unavailable' };
    const response = await fetch(new URL('/rest/v1/rpc/app_check_rate_limit', base), {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_ip_hash: hash('ip', ip), p_user_hash: userId ? hash('user', userId) : null, p_page: rules.page, p_read_api: rules.readApi, p_search: rules.search, p_auth: rules.auth, p_write: rules.write }),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) return { status: 'unavailable' };
    const body: unknown = await response.json();
    if (!Array.isArray(body) || body.length !== 1 || typeof body[0]?.allowed !== 'boolean' || !Number.isInteger(body[0]?.retry_after) || body[0].retry_after < 0) return { status: 'unavailable' };
    if (body[0].allowed && body[0].retry_after === 0) return { status: 'allowed' };
    if (!body[0].allowed && body[0].retry_after > 0 && body[0].retry_after <= 60) return { status: 'limited', retryAfter: body[0].retry_after };
    return { status: 'unavailable' };
  } catch { return { status: 'unavailable' }; }
}
