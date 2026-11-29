import { NextRequest, NextResponse } from 'next/server';
import { adminClient, appOrigin, authClient } from '@/lib/auth/supabase';
import { isOAuthSession, verifyGoogleProof, verifyGoogleOnlySettings } from '@/lib/auth/google-proof.mjs';
import { emitAlert } from '@/lib/alerts';

export async function GET(request: NextRequest) {
  const origin = appOrigin();
  const auth = await authClient();
  const code = request.nextUrl.searchParams.get('code');
  if (code) {
    const { data, error } = await auth.auth.exchangeCodeForSession(code);
    if (!error && data.user?.email) {
      const { data: verified, error: verifyError } = await auth.auth.getUser();
      const { data: claims, error: claimError } = await auth.auth.getClaims();
      const sid = claims?.claims?.session_id;
      const admin = adminClient();
      const { data: allowed } = await admin.from('app_allowlist').select('user_id,email,status,access_epoch').eq('user_id', data.user.id).maybeSingle();
      // Unknown, revoked and unmatched accounts are normal access denials.
      // An already-active account whose verified identity or Google proof fails
      // is an anomaly. Never include account identifiers or tokens in alerts.
      const active=allowed?.status === 'active' && allowed.email === data.user.email.toLowerCase();
      if (active) {
        const identityValid=!verifyError && verified.user?.id === data.user.id && !claimError && isOAuthSession(claims?.claims) && typeof sid === 'string';
        const settingsValid=identityValid && await verifyGoogleOnlySettings(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY);
        const proofValid=settingsValid && await verifyGoogleProof(data.session?.provider_token, verified.user);
        if (identityValid && settingsValid && proofValid && typeof sid === 'string') {
          const { error: sessionError } = await admin.from('app_sessions').insert({ session_id: sid, user_id: data.user.id, access_epoch: allowed.access_epoch });
          if (!sessionError) {
            await admin.from('app_allowlist').update({ last_sign_in: new Date().toISOString(), display_name: typeof data.user.user_metadata?.full_name === 'string' ? data.user.user_metadata.full_name : null }).eq('user_id', data.user.id);
            return NextResponse.redirect(new URL('/', origin));
          }
        } else {
          try { await emitAlert({kind:'auth_anomaly',detail:'A verified sign-in attempt failed an authentication integrity check.'}); }
          catch { console.error('Authentication anomaly alert unavailable'); }
        }
      }
    }
  }
  await auth.auth.signOut();
  return NextResponse.redirect(new URL('/login?error=denied', origin));
}
