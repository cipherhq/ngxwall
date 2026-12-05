import {NextRequest,NextResponse} from 'next/server';
import {adminClient} from '@/lib/auth/supabase';
import {isSchedulerAuthorized} from '@/lib/market/scheduler-auth.mjs';
import {runLateHistory} from '@/lib/market/late-history';
import {emitAlert} from '@/lib/alerts';

export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';

// A distinct route makes delayed late-recovery ticks unable to start a daily check.
export async function GET(request:NextRequest){
  if(!isSchedulerAuthorized(request.headers.get('authorization'),process.env.CRON_SECRET))return new NextResponse('Unauthorized',{status:401,headers:{'Cache-Control':'no-store'}});
  if(request.nextUrl.search)return new NextResponse('Invalid request',{status:400,headers:{'Cache-Control':'no-store'}});
  const wat=new Date(Date.now()+3600000);
  const minute=wat.getUTCHours()*60+wat.getUTCMinutes();
  if(minute<16*60+30||minute>21*60+30)return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});
  const collection=await adminClient().from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle();
  if(collection.error||!collection.data)return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});
  if(!collection.data.enabled)return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});
  try{await runLateHistory();return new NextResponse(null,{status:204,headers:{'Cache-Control':'no-store'}});}
  catch{await emitAlert({kind:'job_failed',detail:'Late NGX price recovery failed. Check market setup.'});return new NextResponse('Temporarily unavailable',{status:503,headers:{'Cache-Control':'no-store'}});}
}
