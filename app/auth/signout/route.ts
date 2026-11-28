import { NextResponse } from 'next/server';
import { appOrigin, authClient, adminClient } from '@/lib/auth/supabase';

export async function POST() {
  const auth = await authClient();
  const { data } = await auth.auth.getClaims();
  const sessionId = data?.claims?.session_id;
  if (typeof sessionId === 'string') await adminClient().from('app_sessions').update({ revoked_at: new Date().toISOString() }).eq('session_id', sessionId);
  await auth.auth.signOut();
  return NextResponse.redirect(new URL('/login', appOrigin()), 303);
}
