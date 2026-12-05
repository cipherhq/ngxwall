import { NextResponse } from 'next/server';
import { appOrigin, authClient } from '@/lib/auth/supabase';

export async function POST() {
  const auth = await authClient();
  const { data, error } = await auth.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${appOrigin()}/auth/callback`,
      queryParams: { prompt: 'select_account' },
    },
  });
  if (error || !data.url) return NextResponse.redirect(new URL('/login?error=signin', appOrigin()), 303);
  return NextResponse.redirect(data.url, 303);
}
