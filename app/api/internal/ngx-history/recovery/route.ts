import {NextRequest,NextResponse}from'next/server';
import {requireOwner}from'@/lib/auth/session';
import {appOrigin}from'@/lib/auth/supabase';
import {resumeDailyNgx}from'@/lib/market/daily-continuation';
import {startHistoryRecovery,resumeHistoryRecovery,recoveryOwnerProgress}from'@/lib/market/history-recovery';
export const runtime='nodejs';export const maxDuration=60;export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function POST(request:NextRequest){
 const owner=await requireOwner();
 if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403,headers});
 if(request.nextUrl.search||Number(request.headers.get('content-length')||'0')>32)return NextResponse.json({error:'invalid_request'},{status:400,headers});
 const body=await request.text(),json=request.headers.get('accept')==='application/json';
 if(body.length>32||(body!=='action=start'&&body!=='action=resume')||(json&&body!=='action=resume'))return NextResponse.json({error:'invalid_request'},{status:400,headers});
 try{
  if(body==='action=start')await startHistoryRecovery(owner.id);
  else{
   const prior=await recoveryOwnerProgress();
   if(!prior.activated||!prior.collectionEnabled)return NextResponse.json({error:'recovery_disabled'},{status:409,headers});
   if(prior.pending>0&&!await resumeDailyNgx())await resumeHistoryRecovery();
  }
  if(json)return NextResponse.json(await recoveryOwnerProgress(),{headers});
  return NextResponse.redirect(new URL('/market-import/history',request.url),303);
 }catch{
  console.error('Bounded historical recovery unavailable');
  return NextResponse.json({error:'recovery_unavailable'},{status:503,headers});
 }
}
