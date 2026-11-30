'use server';
import {redirect} from 'next/navigation';
import {requireOwner} from '@/lib/auth/session';
import {importMarketSetup} from '@/lib/market/setup';
import {adminClient} from '@/lib/auth/supabase';
export async function uploadSetup(form:FormData):Promise<void> {
 await requireOwner();
 const file=form.get('file'), kind=form.get('kind'),source=form.get('source');
 try {
  if(!(file instanceof File) || file.size===0 || file.size>900_000 || typeof kind!=='string' || typeof source!=='string') throw Error('Invalid upload');
  await importMarketSetup(kind,await file.text(),source,form.get('verified')==='on');
 } catch { redirect('/market-setup?status=error'); }
 redirect('/market-setup?status=success');
}

/** Only the owner can stop or resume automated downloads. Price display and
 * owner CSV uploads are separate from this switch. */
export async function setCollectionEnabled(form:FormData):Promise<void> {
 await requireOwner();
 const requested=form.get('enabled');
 let outcome:string;
 try {
  if(requested!=='true' && requested!=='false') throw Error('Invalid collection setting');
  const enabled=requested==='true';
  const result=await adminClient().rpc('market_set_ngx_collection',{p_enabled:enabled});
  if(result.error || !['enabled','draining','stopped'].includes(result.data)) throw Error('Collection setting was not saved');
  outcome=result.data;
 } catch { redirect('/market-setup?collection=error'); }
 redirect(outcome==='draining'?'/market-setup?collection=draining':'/market-setup?collection=saved');
}

export async function setStripSource(form:FormData):Promise<void>{
 const deadlineAt=Date.now()+45000,user=await requireOwner();
 const source=form.get('source'),enabled=form.get('enabled');
 try{
  if(typeof source!=='string'||!['ngx','nfem','ntb','nbs','eia'].includes(source)||!['true','false'].includes(String(enabled)))throw Error('Invalid source');
  const saved=await adminClient().rpc('strip_set_source',{p_actor:user.id,p_source:source,p_enabled:enabled==='true'});
  if(saved.error||saved.data!==true)throw Error('Source setting unavailable');
  if(enabled==='true'&&source!=='ngx'){const {runDailyStrip}=await import('@/lib/market-strip/runner');await runDailyStrip(deadlineAt,user.id);}
 }catch{redirect('/market-setup?strip=error');}
 redirect('/market-setup?strip=saved');
}

export async function loadInitialIndices():Promise<void>{
 const user=await requireOwner();let status='unavailable';
 try{const{bootstrapNgxIndices}=await import('@/lib/market-strip/bootstrap');status=(await bootstrapNgxIndices(user.id)).status;}catch{status='unavailable';}
 redirect(`/market-setup?bootstrap=${status}`);
}

export async function recoverInitialIndices():Promise<void>{
 const user=await requireOwner();let success=false;
 try{const{recoverSavedIndices}=await import('@/lib/market-strip/recovery');success=await recoverSavedIndices(user.id);}catch{success=false;}
 redirect(`/market-setup?recovery=${success?'success':'unavailable'}`);
}

export async function startNbsVerification():Promise<void>{
 const deadline=Date.now()+55000,user=await requireOwner();let outcome='unavailable';
 try{const{verifyNbsOnce}=await import('@/lib/market-strip/nbs-verification');outcome=await verifyNbsOnce(user.id,deadline);}catch{outcome='unavailable';}
 redirect(`/market-setup?nbsVerification=${outcome}`);
}
export async function finalizeNbsVerification():Promise<void>{
 const user=await requireOwner();let finished=false;
 try{const{finalizeExpiredNbsVerification}=await import('@/lib/market-strip/nbs-verification');finished=await finalizeExpiredNbsVerification(user.id);}catch{finished=false;}
 redirect(`/market-setup?nbsVerification=${finished?'failed':'unavailable'}`);
}
