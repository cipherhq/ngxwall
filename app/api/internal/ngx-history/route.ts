import { NextRequest,NextResponse } from 'next/server';
import { isSchedulerAuthorized } from '@/lib/market/scheduler-auth.mjs';
import { resumeDailyNgx } from '@/lib/market/daily-continuation';
import { resumeHistoryBackfill } from '@/lib/market/history-backfill';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
/** Resume only an already owner-frozen run. This route cannot start a run or
 * accept caller dates, source URLs, limits or identity evidence. */
export async function GET(request:NextRequest) {
 if(!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET)) return NextResponse.json({error:'unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
 if(request.nextUrl.search) return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 try {
  if(await resumeDailyNgx()) return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});
  return NextResponse.json(await resumeHistoryBackfill(),{headers:{'Cache-Control':'no-store'}});}
 catch {console.error('NGX history step unavailable');return NextResponse.json({error:'history_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});}
}
