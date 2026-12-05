import { createServerClient } from '@supabase/ssr';
import { isIP } from 'node:net';
import { NextResponse, type NextRequest } from 'next/server';
import { checkLimits } from '@/lib/rate-limit/check';
import { alertOwnerOfProtectionFailure } from '@/lib/rate-limit/alert';
import { classifyRequest, denialBody, platformIp } from '@/lib/rate-limit/policy.mjs';
import { isSchedulerAuthorized } from '@/lib/market/scheduler-auth.mjs';

// Rate checks run before page rendering/cache; authentication remains enforced
// independently in the protected server components and actions.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  // A scheduled GET performs a write: apply the same fail-closed service
  // quota as an interactive write in addition to the IP-keyed auth limit.
  const schedulerSubject = request.method === 'GET' ? ({ '/api/internal/ngx-eod': 'service:ngx-eod', '/api/internal/ngx-late-history': 'service:ngx-late-history', '/api/internal/ngx-history':'service:ngx-history', '/api/internal/news': 'service:news', '/api/internal/news/tag': 'service:news-tag', '/api/internal/stage5': 'service:stage5' } as Record<string,string>)[request.nextUrl.pathname] : undefined;
  const schedulerRequest = Boolean(schedulerSubject);
  const classified = classifyRequest(request.nextUrl.pathname, request.method, request.nextUrl.searchParams.size > 0);
  const rules = schedulerRequest ? { ...classified, write: true } : classified;
  const ip = platformIp(request.headers, process.env.VERCEL === '1', isIP);
  let client: ReturnType<typeof createServerClient> | null = null;
  if (url && key) {
    client = createServerClient(url, key, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll(items) {
          items.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          items.forEach(({ name, value, options }) => response.cookies.set(name, value, { ...options, httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' }));
        },
      },
    });
  }
  // The scheduler must pass an IP-keyed auth limit before bearer verification.
  // This exemption is exact-path and GET-only; the route re-verifies the token.
  let verifiedUser: string | null = null;
  if (schedulerRequest) {
    const authLimit = await checkLimits(ip, null, { ...rules, auth: true, write: false });
    if (authLimit.status === 'limited') return NextResponse.json(denialBody(authLimit.retryAfter), { status: 429, headers: { 'Retry-After': String(authLimit.retryAfter), 'Cache-Control': 'no-store' } });
    if (authLimit.status === 'unavailable') {
      console.error('Rate-limit protection unavailable');
      await alertOwnerOfProtectionFailure();
      return new NextResponse('Temporarily unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!isSchedulerAuthorized(request.headers.get('authorization'), process.env.CRON_SECRET)) return new NextResponse('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store' } });
    // A stable, server-selected service subject gets the same write quota.
    verifiedUser = schedulerSubject!;
  }
  // Human write limits use a verified user, never a caller-provided header.
  if (rules.write && !schedulerRequest) {
    if (!client) return new NextResponse('Temporarily unavailable', { status: 503 });
    try {
      const { data, error } = await client.auth.getUser();
      if (error || !data.user) return new NextResponse('Unauthorized', { status: 401 });
      verifiedUser = data.user.id;
    } catch { return new NextResponse('Temporarily unavailable', { status: 503 }); }
  }
  const result = rules.auth || rules.write ? await checkLimits(ip, verifiedUser, rules) : { status: 'allowed' as const };
  if (result.status === 'limited') {
    const headers = { 'Retry-After': String(result.retryAfter), 'Cache-Control': 'no-store' };
    if (rules.api) return NextResponse.json(denialBody(result.retryAfter), { status: 429, headers });
    return new NextResponse("You're going a bit fast. Please try again in a minute.", { status: 429, headers });
  }
  if (result.status === 'unavailable') {
    console.error('Rate-limit protection unavailable');
    await alertOwnerOfProtectionFailure();
    return new NextResponse('Temporarily unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  if (client && !rules.write) {
    try { await client.auth.getUser(); }
    catch { return new NextResponse('Temporarily unavailable', { status: 503 }); }
  }
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
