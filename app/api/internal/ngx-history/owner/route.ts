import { NextRequest,NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { resumeDailyNgx } from '@/lib/market/daily-continuation';
import { resumeHistoryBackfill,startHistoryBackfill } from '@/lib/market/history-backfill';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
export async function POST(request:NextRequest) {
 const user=await requireOwner();
 if(request.headers.get('origin')!==appOrigin()) return NextResponse.json({error:'forbidden'},{status:403,headers:{'Cache-Control':'no-store'}});
 if(request.nextUrl.search || Number(request.headers.get('content-length')||'0')>128) return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 const body=await request.text();
 if(body!=='action=start' && body!=='action=resume') return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 try {
  if(body==='action=start') await startHistoryBackfill(user.id);
  else if(!await resumeDailyNgx()) await resumeHistoryBackfill();
  return NextResponse.redirect(new URL('/market-import/history',request.url),303);
 } catch {
  console.error('NGX owner history operation unavailable');
  return NextResponse.redirect(new URL('/market-import/history?status=unavailable',request.url),303);
 }
}
