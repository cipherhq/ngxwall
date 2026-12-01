import {createHash}from'node:crypto';
import {NextRequest,NextResponse}from'next/server';
import {requireOwner}from'@/lib/auth/session';
import {adminClient}from'@/lib/auth/supabase';
import {primaryTarget}from'@/lib/fundamentals/manifest.mjs';
export const runtime='nodejs';export const maxDuration=60;export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export async function GET(request:NextRequest){
 const deadline=Date.now()+55000;
 await requireOwner();
 const entries=[...request.nextUrl.searchParams];
 const target=entries.length===1&&entries[0][0]==='target'?primaryTarget(entries[0][1]):null;
 if(!target||entries[0][1]!==target.id)return NextResponse.json({error:'invalid_request'},{status:400,headers});
 try{
  if(Date.now()>=deadline)throw Error('Download deadline');
  const db=adminClient(),receipt=await db.from('primary_source_receipts').select('body_sha256,bytes,media_type,http_status').eq('target_id',target.id).single();
  const r=receipt.data;
  if(receipt.error||!r||r.http_status!==200||r.media_type!=='application/pdf'||!Number.isSafeInteger(r.bytes)||r.bytes<5||r.bytes>41943040||!/^[a-f0-9]{64}$/.test(r.body_sha256))throw Error('Unavailable');
  if(Date.now()>=deadline)throw Error('Download deadline');
  const count=Math.ceil(r.bytes/1048576);
  async function chunk(sequence:number){
   if(Date.now()>=deadline)throw Error('Download deadline');
   const result=await db.from('primary_capture_chunks').select('body_base64,bytes,sha256').eq('target_id',target!.id).eq('sequence',sequence).single(),c=result.data;
   if(result.error||!c||typeof c.body_base64!=='string'||c.body_base64.length>1398104||!/^[A-Za-z0-9+/]+={0,2}$/.test(c.body_base64)||!Number.isSafeInteger(c.bytes)||c.bytes<1||c.bytes>1048576||!/^[a-f0-9]{64}$/.test(c.sha256))throw Error('Invalid chunk');
   const bytes=Buffer.from(c.body_base64,'base64');
   const expected=sequence<count?1048576:r!.bytes-(count-1)*1048576;
   if(bytes.byteLength!==c.bytes||bytes.byteLength!==expected||createHash('sha256').update(bytes).digest('hex')!==c.sha256||Date.now()>=deadline)throw Error('Invalid chunk');
   return bytes;
  }
  // Validate the complete retained hash before returning a download. A second
  // bounded pass streams immutable chunks without buffering a large response.
  const digest=createHash('sha256');for(let n=1;n<=count;n++)digest.update(await chunk(n));
  if(digest.digest('hex')!==r.body_sha256)throw Error('Invalid retained hash');
  let sequence=1,stopped=false;const streamed=createHash('sha256');
  const stream=new ReadableStream<Uint8Array>({
   async pull(controller){
    try{if(stopped)return;const bytes=await chunk(sequence);if(stopped)return;streamed.update(bytes);controller.enqueue(bytes);sequence++;
     if(sequence>count){if(streamed.digest('hex')!==r!.body_sha256)throw Error('Invalid retained hash');stopped=true;controller.close();}
    }catch{stopped=true;controller.error(new Error('Retained document unavailable'));}
   },cancel(){stopped=true;},
  });
  return new NextResponse(stream,{headers:{...headers,'Content-Type':'application/pdf','Content-Length':String(r.bytes),'Content-Disposition':`attachment; filename="${target.id}-${r.body_sha256}.pdf"`}});
 }catch{return NextResponse.json({error:'document_unavailable'},{status:503,headers});}
}
