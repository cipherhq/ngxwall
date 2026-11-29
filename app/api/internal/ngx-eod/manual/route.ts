import { NextRequest, NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { MANUAL_TRADE_DATE, runAuthorizedManualEod } from '@/lib/market/manual-eod';

export const runtime = 'nodejs';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(request:NextRequest) {
  await requireOwner();
  if (request.headers.get('origin') !== appOrigin()) return NextResponse.json({error:'forbidden'},{status:403});
  if (request.nextUrl.search || (await request.text()) !== '') return NextResponse.json({error:'invalid_request'},{status:400});
  const result = await runAuthorizedManualEod();
  return NextResponse.json(result.status===200 ? {trade_date:MANUAL_TRADE_DATE,count:result.count,mutual_funds_skipped:result.mutualFundsSkipped} : {error:result.status===410?'authorization_expired':result.status===409?'import_not_permitted':'import_failed'}, {status:result.status,headers:{'Cache-Control':'no-store'}});
}
