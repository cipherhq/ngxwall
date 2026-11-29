import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { runPendingNewsTags } from '@/lib/news/tagging';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
/** A bounded owner action, never a reader request or caller-selected prompt. */
export async function POST(request:NextRequest) {
  await requireOwner();
  if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403});
  if(request.nextUrl.search||(await request.text())!=='')return NextResponse.json({error:'invalid_request'},{status:400});
  let state='unavailable';
  try { state=(await runPendingNewsTags()).status; }
  catch { console.error('Manual news tagging unavailable'); }
  return NextResponse.redirect(new URL(`/news/setup?state=${state}`,appOrigin()),303);
}
