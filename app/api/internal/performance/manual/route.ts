import {NextRequest,NextResponse} from 'next/server';
import {requireOwner} from '@/lib/auth/session';
import {appOrigin} from '@/lib/auth/supabase';
import {runPerformanceJobs} from '@/lib/performance/jobs';
import {emitAlert} from '@/lib/alerts';
export const runtime='nodejs';
export const maxDuration=60;
export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 await requireOwner();
 if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403});
 if(request.nextUrl.search)return NextResponse.json({error:'invalid_request'},{status:400});
 const reader=request.body?.getReader();
 if(reader){try{let ended=false;for(let i=0;i<2;i++){const chunk=await reader.read();if(chunk.done){ended=true;break;}if(chunk.value.byteLength>0)break;}if(!ended)return NextResponse.json({error:'invalid_request'},{status:400});}catch{return NextResponse.json({error:'invalid_request'},{status:400});}finally{await reader.cancel().catch(()=>{});}}
 let state='processed';
 try{await runPerformanceJobs();}catch{
  state='failed';console.error('Performance processing unavailable');
  if(!await emitAlert({kind:'job_failed',detail:'Suggestion outcomes or race processing failed. Check owner operations.'}))console.error('Performance alert persistence unavailable');
 }
 return NextResponse.redirect(new URL(`/paper/benchmarks?state=${state}`,appOrigin()),303);
}
