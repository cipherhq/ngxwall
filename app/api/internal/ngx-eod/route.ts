import { NextRequest, NextResponse } from 'next/server';
import { adminClient } from '@/lib/auth/supabase';
import { isSchedulerAuthorized } from '@/lib/market/scheduler-auth.mjs';
import { runScheduledImport } from '@/lib/market/scheduler-runner.mjs';
import { importOfficialEod } from '@/lib/market/official';
import { officialSummaryUrl } from '@/lib/market/official-parser.mjs';
import { emitAlert } from '@/lib/alerts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** A scheduler carrying the server secret may trigger only a configured EOD
 * slot on a verified trading day. The request cannot specify a date or URL. */
export async function GET(request:NextRequest) {
  if (!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET)) return new NextResponse('Unauthorized',{status:401,headers:{'Cache-Control':'no-store'}});
  const db=adminClient();
  const status=await runScheduledImport({
    authorization:request.headers.get('authorization'), secret:process.env.CRON_SECRET, now:new Date(),
    calendarLookup:async date=>{
      const r=await db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle();
      if (r.error || !r.data) {
        const failure=await db.from('market_import_runs').insert({market:'NGX',status:'failed',source_url:officialSummaryUrl(date)});
        if (failure.error) console.error('Failed to record missing market calendar');
        return null;
      }
      return r.data.is_trading_day;
    },
    claim:async slot=>{
      const r=await db.rpc('market_claim_scheduler_slot',{p_trade_date:slot.date,p_slot:slot.slot});
      return r.error ? 'error' : r.data===true ? 'claimed' : r.data===false ? 'duplicate' : 'error';
    },
    run:importOfficialEod,
    complete:async (slot,status)=>{
      const r=await db.from('market_scheduler_claims').update({status}).eq('market','NGX').eq('trade_date',slot.date).eq('slot',slot.slot);
      if(r.error) throw new Error('Failed to record job result');
    },
  });
  if (status === 503) await emitAlert({ kind: 'job_failed', detail: 'The scheduled NGX price job failed. Check market setup and import status.' });
  return new NextResponse(status===401?'Unauthorized':status===503?'Temporarily unavailable':null,{status,headers:{'Cache-Control':'no-store'}});
}
