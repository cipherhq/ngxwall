import 'server-only';
import { redirect } from 'next/navigation';
import { adminClient, authClient } from './supabase';
import { canAccess } from './access-policy.mjs';

export type AppUser = { id: string; email: string; role: 'owner' | 'member' };

export async function currentUser(): Promise<AppUser | null> {
  const auth = await authClient();
  const { data: userResult, error: userError } = await auth.auth.getUser();
  if (userError || !userResult.user?.email || userResult.user.app_metadata.provider !== 'google') return null;
  const { data: claims, error: claimsError } = await auth.auth.getClaims();
  const sessionId = claims?.claims?.session_id;
  if (claimsError || typeof sessionId !== 'string') return null;
  const admin = adminClient();
  const [{ data: allowed }, { data: session }, { data: entitlement }] = await Promise.all([
    admin.from('app_allowlist').select('user_id,email,role,status,access_epoch').eq('user_id', userResult.user.id).maybeSingle(),
    admin.from('app_sessions').select('user_id,expires_at,revoked_at,access_epoch').eq('session_id', sessionId).maybeSingle(),
    admin.from('app_entitlements').select('plan_id').eq('user_id', userResult.user.id).maybeSingle(),
  ]);
  if (!entitlement) return null;
  const { data: flag } = await admin.from('app_feature_flags').select('enabled').eq('plan_id', entitlement.plan_id).eq('feature', 'app_access').maybeSingle();
  if (!canAccess({ identity: { id: userResult.user.id, email: userResult.user.email, provider: userResult.user.app_metadata.provider }, allowlist: allowed, session, entitlement, flag }) || !allowed || (allowed.role !== 'owner' && allowed.role !== 'member')) return null;
  return { id: allowed.user_id, email: allowed.email, role: allowed.role };
}

export async function requireUser(): Promise<AppUser> {
  const user = await currentUser();
  if (!user) redirect('/login');
  return user;
}

export async function requireOwner(): Promise<AppUser> {
  const user = await requireUser();
  if (user.role !== 'owner') redirect('/');
  return user;
}
