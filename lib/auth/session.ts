import 'server-only';
import { redirect } from 'next/navigation';
import { adminClient, authClient } from './supabase';
import { canAccess } from './access-policy.mjs';
import { isOAuthSession, verifyGoogleOnlySettings } from './google-proof.mjs';

export type AppUser = { id: string; email: string; role: 'owner' | 'member' };

export async function currentUser(): Promise<AppUser | null> {
  const auth = await authClient();
  const { data: userResult, error: userError } = await auth.auth.getUser();
  if (userError || !userResult.user?.email) return null;
  const { data: claims, error: claimsError } = await auth.auth.getClaims();
  const sessionId = claims?.claims?.session_id;
  if (claimsError || !isOAuthSession(claims?.claims) || typeof sessionId !== 'string' || !await verifyGoogleOnlySettings(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY)) return null;
  const admin = adminClient();
  const [{ data: allowed }, { data: session }, { data: entitlement }] = await Promise.all([
    admin.from('app_allowlist').select('user_id,email,role,status,access_epoch').eq('user_id', userResult.user.id).maybeSingle(),
    admin.from('app_sessions').select('user_id,expires_at,revoked_at,access_epoch').eq('session_id', sessionId).maybeSingle(),
    admin.from('app_entitlements').select('plan_id').eq('user_id', userResult.user.id).maybeSingle(),
  ]);
  if (!entitlement) return null;
  // Member provisioning keeps a permit as a durable fence until activation is
  // confirmed. Fail closed if a lookup fails, including during cleanup.
  if (allowed?.role === 'member') {
    const { data: permit, error: permitError } = await admin.from('app_signup_permits').select('email').eq('email', allowed.email).maybeSingle();
    if (permitError || permit) return null;
  }
  const { data: flag } = await admin.from('app_feature_flags').select('enabled').eq('plan_id', entitlement.plan_id).eq('feature', 'app_access').maybeSingle();
  if (!canAccess({ identity: { id: userResult.user.id, email: userResult.user.email, provider: 'google-verified-session' }, allowlist: allowed, session, entitlement, flag }) || !allowed || (allowed.role !== 'owner' && allowed.role !== 'member')) return null;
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
