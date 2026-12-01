import {NextRequest,NextResponse}from'next/server';
import {requireOwner}from'@/lib/auth/session';
import {adminClient,appOrigin}from'@/lib/auth/supabase';
import {primaryOwnerProgress}from'@/lib/fundamentals/progress';
import {runPrimaryStep}from'@/lib/fundamentals/runtime';
export const runtime='nodejs';export const maxDuration=60;export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
async function boundedBody(request:NextRequest){
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>256))throw Error('Invalid body');
 const reader=request.body?.getReader();if(!reader)return'';
 const parts:Uint8Array[]=[];let size=0;
 try{for(;;){const{done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>256)throw Error('Invalid body');parts.push(value);}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 const bytes=new Uint8Array(size);let at=0;for(const part of parts){bytes.set(part,at);at+=part.length;}return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
export async function POST(request:NextRequest){
 const deadline=Date.now()+55000;
 const owner=await requireOwner();
 if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403,headers});
 if(request.nextUrl.search||request.headers.get('content-type')!=='application/x-www-form-urlencoded')return NextResponse.json({error:'invalid_request'},{status:400,headers});
 let body:string;try{body=await boundedBody(request);}catch{return NextResponse.json({error:'invalid_request'},{status:400,headers});}
 const control=/^action=(start|resume|stop|run)$/.exec(body);
 const acceptance=/^action=accept&digest=([a-f0-9]{64})&revision=(0|[1-9]\d{0,14})&sourceRevision=(0|[1-9]\d{0,14})$/.exec(body);
 if(!control&&!acceptance)return NextResponse.json({error:'invalid_request'},{status:400,headers});
 try{
  if(control?.[1]==='stop'){
   const result=await adminClient().rpc('primary_set_operation',{p_owner:owner.id,p_enabled:false});if(result.error)throw Error('Operation unavailable');
  }else{
   if(Date.now()>=deadline)throw Error('Operation deadline');
   const before=await primaryOwnerProgress();
   if(Date.now()>=deadline)throw Error('Operation deadline');
   if(!before.collectionEnabled)return NextResponse.json({error:'collection_stopped'},{status:409,headers});
   if(control?.[1]==='start'||control?.[1]==='resume'){
    const result=await adminClient().rpc('primary_set_operation',{p_owner:owner.id,p_enabled:true});if(result.error)throw Error('Operation unavailable');
   }else{
    if(!before.enabled||!before.activated)return NextResponse.json({error:'operation_stopped'},{status:409,headers});
    if(acceptance){
     const result=await adminClient().rpc('primary_accept',{p_owner:owner.id,p_digest:acceptance[1],p_operation_revision:Number(acceptance[2]),p_source_revision:Number(acceptance[3])});if(result.error)throw Error('Acceptance unavailable');
    }else if(before.pending>0)await runPrimaryStep(deadline);
   }
  }
  return NextResponse.json(await primaryOwnerProgress(),{headers});
 }catch{
  console.error('Primary fundamentals operation unavailable');
  return NextResponse.json({error:'operation_unavailable'},{status:503,headers});
 }
}
