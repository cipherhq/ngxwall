import {NextRequest,NextResponse} from 'next/server';
import {isSchedulerAuthorized} from '@/lib/market/scheduler-auth.mjs';
import {runPaperJobs} from '@/lib/paper/engine';
import {runForecastJob} from '@/lib/reports/runner';
import {emitAlert} from '@/lib/alerts';
import {resumeDailyNgx} from '@/lib/market/daily-continuation';
import {runDailyStrip} from '@/lib/market-strip/runner';
import {runPerformanceJobs} from '@/lib/performance/jobs';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
/** Existing included dispatch also resumes due daily collection; it cannot
 * start or resume the one-time historical allowance. The original deadline
 * bounds all remaining provider work after a daily continuation. */
export async function GET(request:NextRequest){
 const deadlineAt=Date.now()+55000;
 if(request.method!=='GET'||!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET))return NextResponse.json({error:'unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
 if(request.nextUrl.search)return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 const stripPromise=runDailyStrip(Math.min(deadlineAt,Date.now()+45000));
 try{
  await resumeDailyNgx();
  const paper=await runPaperJobs();
  const forecast=await runForecastJob('scheduled',deadlineAt);
  // Run projections after financial model settlement, so a projection timeout
  // cannot strand an otherwise completed provider request.
  const performance=await runPerformanceJobs();
  const strip=await stripPromise;
  return NextResponse.json({paper,forecast,performance,strip},{headers:{'Cache-Control':'no-store'}});
 }catch{
  await stripPromise;
  console.error('Stage 5 jobs unavailable');
  await emitAlert({kind:'job_failed',detail:'Reports, paper simulation or performance processing failed. Check owner operations.'});
  return NextResponse.json({error:'temporarily_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
 }
}
