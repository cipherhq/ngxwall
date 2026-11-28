import { NextResponse } from 'next/server';
import { adminClient, appOrigin, authClient } from '@/lib/auth/supabase';

import { ensureOwner } from '@/lib/auth/provision-owner.mjs';

export async function POST() {
  const origin = appOrigin();
  try {
    await ensureOwner(adminClient(), process.env.OWNER_EMAIL);
  } catch {
    return NextResponse.redirect(new URL('/login?error=signin', origin), 303);
  }
  const auth = await authClient();
  const { data, error } = await auth.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: `${appOrigin()}/auth/callback` } });
  if (error || !data.url) return NextResponse.redirect(new URL('/login?error=signin', appOrigin()), 303);
  return NextResponse.redirect(data.url, 303);
}
