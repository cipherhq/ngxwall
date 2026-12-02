'use server';

import { redirect } from 'next/navigation';
import { requireOwner } from '@/lib/auth/session';
import { importOwnerCsv } from '@/lib/market/import';
import { adminClient } from '@/lib/auth/supabase';
import { emitAlert } from '@/lib/alerts';

/** An owner-controlled import only; never reachable from public page actions. */
export async function uploadPrices(formData: FormData): Promise<void> {
  await requireOwner();
  const item = formData.get('file');
  const source = formData.get('source');
  let count = 0;
  let stage = 'upload_validation';
  try {
    if (!(item instanceof File) || item.size === 0 || item.size > 900_000 || typeof source !== 'string') throw new Error('Invalid upload');
    stage = 'csv_import';
    count = await importOwnerCsv(await item.text(), source);
  } catch {
    try {
      const {error}=await adminClient().from('market_import_runs').insert({market:'NGX',status:'failed',source_url:'https://doclib.ngxgroup.com/',failure_stage:stage,failure_reason:stage==='upload_validation'?'invalid upload':'CSV validation or persistence failed',input_id:'owner_csv'});
      if(error) console.error('Failed to record CSV import failure');
    } catch { console.error('Failed to record CSV import failure'); }
    await emitAlert({kind:'price_import_failed',detail:'The latest NGX price import failed.'});
    redirect('/market-import?status=error');
  }
  redirect(`/market-import?status=success&count=${count}`);
}

/** Cached official sections only; no source download, model call or price write. */
export async function refreshRecordedSectors():Promise<void>{
 await requireOwner();
 let status='sectors-ready';
 try {const {applyLatestCachedSectors}=await import('@/lib/market/sector-provenance');await applyLatestCachedSectors();}
 catch {status='sectors-error';}
 redirect('/market-import?status='+status);
}
