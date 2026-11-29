'use server';
import {redirect} from 'next/navigation';
import {requireOwner} from '@/lib/auth/session';
import {importMarketSetup} from '@/lib/market/setup';
export async function uploadSetup(form:FormData):Promise<void> {
 await requireOwner();
 const file=form.get('file'), kind=form.get('kind'),source=form.get('source');
 try {
  if(!(file instanceof File) || file.size===0 || file.size>900_000 || typeof kind!=='string' || typeof source!=='string') throw Error('Invalid upload');
  await importMarketSetup(kind,await file.text(),source,form.get('verified')==='on');
 } catch { redirect('/market-setup?status=error'); }
 redirect('/market-setup?status=success');
}
