import 'server-only';
import{adminClient}from'@/lib/auth/supabase';
import{PRIMARY_TARGETS}from'./manifest.mjs';
export type PrimaryProgress={operationId:string;activated:boolean;enabled:boolean;collectionEnabled:boolean;revision:number;sourceRevision:number;requests:number;received:number;failed:number;pending:number;nextDueAt:string|null;targets:Array<{id:string;slot:number;symbol:string|null;purpose:string;url:string|null;active:boolean;status:string;attempts:number;offlineChecks:number;cacheOnly:boolean;reason:string|null;sha256:string|null;bytes:number|null;pages:number|null}>};
/** Owner-only callers; bounded metadata only, never chunks or acquisition. */
export async function primaryOwnerProgress():Promise<PrimaryProgress>{
 const db=adminClient();const[operation,targets,receipts,validations,flag,timing]=await Promise.all([
  db.from('primary_operation').select('id,activated_at,enabled,revision').single(),
  db.from('primary_targets').select('id,slot,symbol,purpose,source_url,active,status,attempts,offline_checks,cache_only,due_at,expires_at,reason').order('slot'),
  db.from('primary_source_receipts').select('target_id,body_sha256,bytes'),
  db.from('primary_source_validations').select('target_id,pages'),
  db.from('market_feature_flags').select('enabled,revision').eq('name','ngx_collection_enabled').single(),
  db.rpc('primary_transport_status'),
 ]);
 if(operation.error||targets.error||receipts.error||validations.error||flag.error||timing.error||!operation.data||!targets.data||!receipts.data||!validations.data||!flag.data||!timing.data)throw Error('Primary progress unavailable');
 if(targets.data.length!==12||targets.data.filter(t=>t.active).length!==7||targets.data.some(t=>t.active&&!PRIMARY_TARGETS.some(x=>x.id===t.id&&x.slot===t.slot&&x.url===t.source_url)))throw Error('Primary manifest unavailable');
 if(!Number.isSafeInteger(operation.data.revision)||!Number.isSafeInteger(flag.data.revision))throw Error('Primary revision unavailable');
 const first=targets.data.find(t=>t.active&&['pending','running'].includes(t.status)),clock=timing.data as{lastStartedAt:string|null;cooldownUntil:string|null;oneFlightUntil:string|null};let due:number|null=null;
 if(first){due=Math.max(Date.now(),Date.parse(first.due_at),first.status==='running'?Date.parse(first.expires_at):0);if(first.attempts===0)due=Math.max(due,clock.lastStartedAt?Date.parse(clock.lastStartedAt)+10000:0,clock.cooldownUntil?Date.parse(clock.cooldownUntil):0,clock.oneFlightUntil?Date.parse(clock.oneFlightUntil):0);if(!Number.isFinite(due))throw Error('Primary due time unavailable');}
 return{operationId:operation.data.id,activated:Boolean(operation.data.activated_at),enabled:operation.data.enabled,collectionEnabled:flag.data.enabled,revision:operation.data.revision,sourceRevision:flag.data.revision,requests:targets.data.reduce((n,t)=>n+t.attempts,0),received:targets.data.filter(t=>t.status==='received').length,failed:targets.data.filter(t=>t.status==='failed').length,pending:targets.data.filter(t=>t.active&&['pending','running'].includes(t.status)).length,nextDueAt:due===null?null:new Date(due).toISOString(),targets:targets.data.map(t=>{const receipt=receipts.data.find(r=>r.target_id===t.id),validation=validations.data.find(v=>v.target_id===t.id);return{id:t.id,slot:t.slot,symbol:t.symbol,purpose:t.purpose,url:t.source_url,active:t.active,status:t.status,attempts:t.attempts,offlineChecks:t.offline_checks,cacheOnly:t.cache_only,reason:t.reason,sha256:receipt?.body_sha256??null,bytes:receipt?.bytes??null,pages:validation?.pages??null};})};
}
/** Independently sealed private bytes only. GET callers enforce current owner. */
export async function primaryRetainedBody(target:string):Promise<{body:Uint8Array;sha256:string;bytes:number}>{
 const db=adminClient(),r=await db.from('primary_source_receipts').select('body_sha256,bytes').eq('target_id',target).single();if(r.error||!r.data||!Number.isSafeInteger(r.data.bytes)||r.data.bytes<5||r.data.bytes>40*1024*1024)throw Error('Retained source unavailable');
 const{createHash}=await import('node:crypto');const digest=createHash('sha256'),body=new Uint8Array(r.data.bytes);let at=0;
 for(let sequence=1;at<body.length;sequence++){
  if(sequence>40)throw Error('Retained source incomplete');const c=await db.from('primary_capture_chunks').select('body_base64,bytes,sha256').eq('target_id',target).eq('sequence',sequence).single();
  if(c.error||!c.data||typeof c.data.body_base64!=='string'||c.data.body_base64.length>1398104||! /^[A-Za-z0-9+/]+={0,2}$/.test(c.data.body_base64))throw Error('Retained source unavailable');
  const bytes=new Uint8Array(Buffer.from(c.data.body_base64,'base64'));if(bytes.length!==c.data.bytes||bytes.length<1||bytes.length>1048576||at+bytes.length>body.length||createHash('sha256').update(bytes).digest('hex')!==c.data.sha256)throw Error('Retained source incomplete');
  body.set(bytes,at);digest.update(bytes);at+=bytes.length;
 }
 if(digest.digest('hex')!==r.data.body_sha256)throw Error('Retained source hash mismatch');return{body,sha256:r.data.body_sha256,bytes:body.length};
}
