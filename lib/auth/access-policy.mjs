// Inputs come from server-verified Supabase identity and server-side records.
export function canAccess({ identity, allowlist, session, entitlement, flag, now = Date.now() }) {
  if (!identity?.id || !identity.email || identity.provider !== 'google-verified-session') return false;
  if (!allowlist || allowlist.user_id !== identity.id || allowlist.status !== 'active' || allowlist.email !== identity.email.toLowerCase()) return false;
  if (allowlist.role !== 'owner' && allowlist.role !== 'member') return false;
  if (!session || session.user_id !== identity.id || !allowlist.access_epoch || session.access_epoch !== allowlist.access_epoch || session.revoked_at || !Number.isFinite(Date.parse(session.expires_at)) || Date.parse(session.expires_at) <= now) return false;
  return Boolean(entitlement?.plan_id && flag?.enabled === true);
}
