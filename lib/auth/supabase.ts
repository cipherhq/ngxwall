import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing server configuration: ${name}`);
  return value;
}

export function adminClient() {
  return createClient(required('SUPABASE_URL'), required('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function authClient() {
  const jar = await cookies();
  return createServerClient(required('SUPABASE_URL'), required('SUPABASE_PUBLISHABLE_KEY'), {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (items) => {
        try {
          items.forEach(({ name, value, options }) => jar.set(name, value, { ...options, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' }));
        } catch {
          // Server Components cannot set cookies. Mutating routes perform refresh.
        }
      },
    },
  });
}

export function appOrigin(): string {
  if (process.env.VERCEL_ENV === 'production') return 'https://ngxwall.vercel.app';
  const host = process.env.VERCEL_URL;
  if (process.env.VERCEL_ENV === 'preview' && host && /^[a-z0-9-]+\.vercel\.app$/i.test(host)) return `https://${host}`;
  if (process.env.NODE_ENV !== 'production') return 'http://localhost:3000';
  throw new Error('Missing approved deployment origin');
}
