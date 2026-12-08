import {NextRequest,NextResponse} from 'next/server';
import {isSchedulerAuthorized} from '@/lib/market/scheduler-auth.mjs';
import {runPaperJobs} from '@/lib/paper/engine';
import {runForecastJob} from '@/lib/reports/runner';
import {reportCandidateSlot} from '@/lib/reports/policy.mjs';
import {emitAlert} from '@/lib/alerts';
import {resumeDailyNgx} from '@/lib/market/daily-continuation';
import {runPublicationCheck} from '@/lib/market/publication-runner';
import {runDailyStrip} from '@/lib/market-strip/runner';
import {runPerformanceJobs} from '@/lib/performance/jobs';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
/** Partition existing ticks so source/paper prelude cannot consume a report's
 * protected provider/settlement budget. Actual calendar, materiality and all
 * financial admission/publication fences remain inside the real runner. */
export async function GET(request:NextRequest){
 const startedAt=Date.now(),deadlineAt=startedAt+55000;
 if(request.method!=='GET'||!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET))return NextResponse.json({error:'unauthorized'},{status:401,headers:{'Cache-Control':'no-store'}});
 if(request.nextUrl.search)return NextResponse.json({error:'invalid_request'},{status:400,headers:{'Cache-Control':'no-store'}});
 if(reportCandidateSlot(new Date(startedAt))!==null){
  try{
   const forecast=await runForecastJob('scheduled',deadlineAt);
   // All outcomes defer maintenance, including duplicates/busy/uncertain.
   // A skipped report must not race a generation admitted by another worker.
   return NextResponse.json({paper:null,forecast,performance:null,strip:[]},{headers:{'Cache-Control':'no-store'}});
  }catch{
   console.error('Stage 5 Forecast dispatch unavailable');
   await emitAlert({kind:'job_failed',detail:'Reports, paper simulation or performance processing failed. Check owner operations.'});
   return NextResponse.json({error:'temporarily_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
 }
 // Final reconciliation after the last source slot, before 21:45 WAT.
 const tick=new Date(startedAt);
 const paperOnly=tick.getUTCHours()===20 && tick.getUTCMinutes()>=40 && tick.getUTCMinutes()<45;
 const stripPromise=paperOnly?Promise.resolve([]):runDailyStrip(Math.min(deadlineAt,Date.now()+45000));
 try{
  if(paperOnly)return NextResponse.json({paper:await runPaperJobs(),forecast:null,performance:null,strip:[]},{headers:{'Cache-Control':'no-store'}});
  const daily=await resumeDailyNgx(deadlineAt);
  // Only this non-report branch can coalesce the one current unspent lookup.
  // Existing positive/import work always gets the source clock first.
  if(!daily)await runPublicationCheck(deadlineAt);
  let ranked:string[]=[];
  // Two bounded batches per hour, using only the existing maintenance ticks.
  const warm=[15,45].includes(tick.getUTCMinutes());
  const batch=Math.floor(startedAt/1800000);
  const paper=await runPaperJobs(warm?symbols=>{ranked=symbols;}:undefined,batch);
  const performance=await runPerformanceJobs();
  const strip=await stripPromise;
  // Reuse the Wall cache after all required jobs, never at the 21:40 paper tick.
  if(ranked.length&&deadlineAt-Date.now()>12000){
    try{
      const {ownerFacts}=await import('@/lib/market/provider');
      const results=await ownerFacts(ranked);
      console.info('Investo scheduled coverage',results.length,results.filter(r=>r.facts).length,results.filter(r=>r.vendor).length);
    }catch{console.error('Investo scheduled cache unavailable');}
  }
  return NextResponse.json({paper,forecast:null,performance,strip},{headers:{'Cache-Control':'no-store'}});
 }catch{
  await stripPromise;
  console.error('Stage 5 jobs unavailable');
  await emitAlert({kind:'job_failed',detail:'Reports, paper simulation or performance processing failed. Check owner operations.'});
  return NextResponse.json({error:'temporarily_unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
 }
}
