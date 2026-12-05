import { NextRequest, NextResponse } from 'next/server';
import { adminClient } from '@/lib/auth/supabase';
import { isSchedulerAuthorized } from '@/lib/market/scheduler-auth.mjs';
import { runScheduledImport } from '@/lib/market/scheduler-runner.mjs';
import {runDec1EveningRecovery,dec1EveningInertTick} from '@/lib/market/dec1-evening-runner';
import {runPublicationCheck} from '@/lib/market/publication-runner';
import {runLateHistory} from '@/lib/market/late-history';
import { officialSummaryUrl } from '@/lib/market/official-parser.mjs';
import { emitAlert } from '@/lib/alerts';

export const runtime = 'nodejs';
// Owner-approved permit expiry relies on Vercel terminating this invocation
// within 60 seconds; do not call the importer from longer-lived runtimes.
export const maxDuration = 60;
export const dynamic = 'force-dynamic';
/** A scheduler carrying the server secret may trigger only a configured EOD
 * slot on a verified trading day. The request cannot specify a date or URL. */
export async function GET(request:NextRequest) {
  if (!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET)) return new NextResponse('Unauthorized',{status:401,headers:{'Cache-Control':'no-store'}});
  if(request.nextUrl.search)return new NextResponse('Invalid request',{status:400,headers:{'Cache-Control':'no-store'}});
  if(dec1EveningInertTick())return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});
  const deadlineAt=Date.now()+55000;
  const db=adminClient();
  const collection=await db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle();
  if (collection.error || !collection.data) {
    console.error('NGX collection setting unavailable');
    return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});
  }
  if (!collection.data.enabled) return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});
  // Extra owner-authorized late-recovery ticks cannot start a daily index job.
  const utcNow=new Date();
  const lateTick=utcNow.getUTCMinutes()%15===7 &&
    ((utcNow.getUTCHours()===15 && utcNow.getUTCMinutes()>=30) ||
     (utcNow.getUTCHours()>=16 && utcNow.getUTCHours()<=19) ||
     (utcNow.getUTCHours()===20 && utcNow.getUTCMinutes()<=22));
  if(lateTick){
    try{await runLateHistory();return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});}
    catch{await emitAlert({kind:'job_failed',detail:'Late NGX price recovery failed. Check market setup.'});return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});}
  }
  try{if(await runDec1EveningRecovery(deadlineAt))return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});}
  catch{await emitAlert({kind:'job_failed',detail:'The scheduled NGX price job failed. Check market setup and import status.'});return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});}
  const date=new Date(Date.now()+3600000).toISOString().slice(0,10);
  const calendar=await db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle();
  if(calendar.error||!calendar.data)return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});
  if(calendar.data.is_trading_day){
    try{await runPublicationCheck();return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});}
    catch{await emitAlert({kind:'job_failed',detail:'The scheduled NGX price job failed. Check market setup and import status.'});return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});}
  }
  // Later lookup slots are not extra closed-day scheduler attempts.
  const wat=new Date(Date.now()+3600000);if(wat.getUTCHours()>18)return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});
  const status=await runScheduledImport({
    authorization:request.headers.get('authorization'), secret:process.env.CRON_SECRET, now:new Date(),
    calendarLookup:async date=>{
      const r=await db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle();
      return r.error || !r.data ? null : r.data.is_trading_day;
    },
    claim:async slot=>{
      const r=await db.rpc('market_claim_scheduler_slot',{p_trade_date:slot.date,p_slot:slot.slot});
      return r.error ? undefined : r.data;
    },
    // This legacy path is used for positive calendar-only no-session receipts.
    // Trading days go only through the publication-aware admission below.
    run:async()=>{throw Error('Publication evidence required');},
    complete:async (slot,token,status)=>{
      const r=await db.rpc('market_finish_scheduler_slot',{p_trade_date:slot.date,p_slot:slot.slot,p_token:token,p_status:status,p_source_url:officialSummaryUrl(slot.date)});
      if(r.error) throw new Error('Failed to record job result');
      if(r.data===true && status==='failed') await emitAlert({kind:'price_import_failed',detail:'The latest NGX price import failed.'});
      return r.data===true;
    },
  });
  if (status === 503) await emitAlert({ kind: 'job_failed', detail: 'The scheduled NGX price job failed. Check market setup and import status.' });
  return new NextResponse(status===401?'Unauthorized':status===503?'Temporarily unavailable':null,{status,headers:{'Cache-Control':'no-store'}});
}
