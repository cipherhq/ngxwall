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
 try {
  if(requested!=='true' && requested!=='false') throw Error('Invalid collection setting');
  const enabled=requested==='true';
  const result=await adminClient().from('market_feature_flags').update({enabled}).eq('name','ngx_collection_enabled').select('enabled').maybeSingle();
  if(result.error || result.data?.enabled!==enabled) throw Error('Collection setting was not saved');
 } catch { redirect('/market-setup?collection=error'); }
 redirect('/market-setup?collection=saved');
}
