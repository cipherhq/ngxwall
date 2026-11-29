import {NextRequest,NextResponse} from 'next/server';
import {isSchedulerAuthorized} from '@/lib/market/scheduler-auth.mjs';
import {runPaperJobs} from '@/lib/paper/engine';
import {runForecastJob} from '@/lib/reports/runner';
import {emitAlert} from '@/lib/alerts';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
/** Stored-data jobs only; no price/news import is invoked here. */
export async function GET(request:NextRequest){
 if(request.method!=='GET'||!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET))return NextResponse.json({error:'unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
 if(request.nextUrl.search)return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 try{
  const paper=await runPaperJobs();
  const forecast=await runForecastJob('scheduled');
  return NextResponse.json({paper,forecast},{headers:{'Cache-Control':'no-store'}});
 }catch{
  console.error('Stage 5 jobs unavailable');
  await emitAlert({kind:'job_failed',detail:'Reports or paper simulation processing failed. Check owner operations.'});
  return NextResponse.json({error:'temporarily_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
 }
}
