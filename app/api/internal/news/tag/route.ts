import { NextRequest, NextResponse } from 'next/server';
import { isSchedulerAuthorized } from '@/lib/market/scheduler-auth.mjs';
import { runPendingNewsTags } from '@/lib/news/tagging';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
export async function GET(request:NextRequest) {
  if(!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET))return NextResponse.json({error:'unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
  if(request.nextUrl.search)return NextResponse.json({error:'invalid_request'},{status:400});
  try { return NextResponse.json(await runPendingNewsTags(),{headers:{'Cache-Control':'no-store'}}); }
  catch { console.error('News tagging unavailable');return NextResponse.json({error:'temporarily_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}}); }
}
