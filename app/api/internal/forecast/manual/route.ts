import {NextRequest,NextResponse} from 'next/server';
import {requireOwner} from '@/lib/auth/session';
import {appOrigin} from '@/lib/auth/supabase';
import {runForecastJob} from '@/lib/reports/runner';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 const deadlineAt=Date.now()+55000;
 await requireOwner();
 if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403});
 if(request.nextUrl.search||(await request.text())!=='')return NextResponse.json({error:'invalid_request'},{status:400});
 let state='unavailable';
 try{state=(await runForecastJob('manual',deadlineAt)).status;}catch{console.error('Manual forecast unavailable');}
 return NextResponse.redirect(new URL(`/forecast?state=${encodeURIComponent(state)}`,appOrigin()),303);
}
