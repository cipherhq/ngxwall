import { NextRequest,NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { resumeDailyNgx } from '@/lib/market/daily-continuation';
import { recoverHistoryIdentity,resumeHistoryBackfill,startHistoryBackfill } from '@/lib/market/history-backfill';
import { historyOwnerProgress } from '@/lib/market/history-progress';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
export async function POST(request:NextRequest) {
 const user=await requireOwner();
 if(request.headers.get('origin')!==appOrigin()) return NextResponse.json({error:'forbidden'},{status:403,headers:{'Cache-Control':'no-store'}});
 if(request.nextUrl.search || Number(request.headers.get('content-length')||'0')>128) return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 const body=await request.text();
 const recovery=/^action=recover&date=(\d{4}-\d{2}-\d{2})$/.exec(body);
 if(body.length>128 || (body!=='action=start' && body!=='action=resume' && !recovery)) return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 const json=request.headers.get('accept')==='application/json';
 if(json && body!=='action=resume') return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 try {
  if(json) {
   const before=await historyOwnerProgress();
   if(!before.collectionEnabled)return NextResponse.json({error:'collection_stopped'},{status:409,headers:{'Cache-Control':'no-store'}});
   if(before.pending===0)return NextResponse.json(before,{headers:{'Cache-Control':'no-store'}});
  }
  if(body==='action=start') await startHistoryBackfill(user.id);
  else if(recovery) {
   const recovered=await recoverHistoryIdentity(user.id,recovery[1]);
   return NextResponse.redirect(new URL(`/market-import/history?status=${recovered?'recovered':'not_recovered'}`,request.url),303);
  }
  else if(!await resumeDailyNgx()) await resumeHistoryBackfill();
  if(json)return NextResponse.json(await historyOwnerProgress(),{headers:{'Cache-Control':'no-store'}});
  return NextResponse.redirect(new URL('/market-import/history',request.url),303);
 } catch {
  console.error('NGX owner history operation unavailable');
  if(json)return NextResponse.json({error:'history_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
  return NextResponse.redirect(new URL('/market-import/history?status=unavailable',request.url),303);
 }
}
