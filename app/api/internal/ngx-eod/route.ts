import { NextRequest, NextResponse } from 'next/server';
import { adminClient } from '@/lib/auth/supabase';
import { isSchedulerAuthorized } from '@/lib/market/scheduler-auth.mjs';
import { runScheduledImport } from '@/lib/market/scheduler-runner.mjs';
import { importOfficialEod } from '@/lib/market/official';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** A scheduler carrying the server secret may trigger only a configured EOD
 * slot on a verified trading day. The request cannot specify a date or URL. */
export async function POST(request:NextRequest) {
  if (!isSchedulerAuthorized(request.headers.get('authorization'),process.env.NGX_SCHEDULER_SECRET)) return new NextResponse('Unauthorized',{status:401,headers:{'Cache-Control':'no-store'}});
  const db=adminClient();
  const status=await runScheduledImport({
    authorization:request.headers.get('authorization'), secret:process.env.NGX_SCHEDULER_SECRET, now:new Date(),
    calendarLookup:async date=>{
      const r=await db.from('market_calendar').select('is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle();
      return r.error || !r.data ? null : r.data.is_trading_day;
    },
    claim:async slot=>{
      const r=await db.from('market_scheduler_claims').insert({market:'NGX',trade_date:slot.date,slot:slot.slot,status:'running'});
      return r.error?.code==='23505' ? 'duplicate' : r.error ? 'error' : 'claimed';
    },
    run:importOfficialEod,
    complete:async (slot,status)=>{
      const r=await db.from('market_scheduler_claims').update({status}).eq('market','NGX').eq('trade_date',slot.date).eq('slot',slot.slot);
      if(r.error) throw new Error('Failed to record job result');
    },
  });
  return new NextResponse(status===401?'Unauthorized':status===503?'Temporarily unavailable':null,{status,headers:{'Cache-Control':'no-store'}});
}
