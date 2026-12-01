import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { runPendingNewsTags } from '@/lib/news/tagging';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
/** A bounded owner action, never a reader request or caller-selected prompt. */
export async function POST(request:NextRequest) {
  const jobDeadlineAt=Date.now()+55_000;
  await requireOwner();
  if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403,headers:{'Cache-Control':'no-store'}});
  if(request.nextUrl.search||(await request.text())!=='')return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
  let state='unavailable';
  try { const result=await runPendingNewsTags(jobDeadlineAt);state=['deadline','selection_conflict'].includes(result.status)?'unavailable':result.status; }
  catch { console.error('Manual news tagging unavailable'); }
  return NextResponse.redirect(new URL(`/news/setup?state=${state}`,appOrigin()),{status:303,headers:{'Cache-Control':'no-store'}});
}
