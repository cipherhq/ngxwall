type Identity = { id: string; email: string; provider: string };
type Allowlist = { user_id: string; email: string; role: string; status: string; access_epoch: string };
type Session = { user_id: string; access_epoch: string; expires_at: string; revoked_at: string | null };
export function canAccess(input: { identity: Identity | null; allowlist: Allowlist | null; session: Session | null; entitlement: { plan_id: string } | null; flag: { enabled: boolean } | null; now?: number }): boolean;
