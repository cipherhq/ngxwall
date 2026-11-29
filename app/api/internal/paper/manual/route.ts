import {NextRequest,NextResponse} from 'next/server';
import {requireOwner} from '@/lib/auth/session';
import {appOrigin} from '@/lib/auth/supabase';
import {runPaperJobs} from '@/lib/paper/engine';
import {emitAlert} from '@/lib/alerts';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 await requireOwner();
 if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403});
 if(request.nextUrl.search||(await request.text())!=='')return NextResponse.json({error:'invalid_request'},{status:400});
 let state='processed';
 try{await runPaperJobs();}catch{
  state='failed';console.error('Manual paper simulation unavailable');
  await emitAlert({kind:'job_failed',detail:'Paper simulation processing failed. Check owner operations.'});
 }
 return NextResponse.redirect(new URL(`/paper/setup?state=${state}`,appOrigin()),303);
}
