'use server';

import { redirect } from 'next/navigation';
import { requireOwner } from '@/lib/auth/session';
import { importOwnerCsv } from '@/lib/market/import';

/** An owner-controlled import only; never reachable from public page actions. */
export async function uploadPrices(formData: FormData): Promise<void> {
  await requireOwner();
  const item = formData.get('file');
  const source = formData.get('source');
  let count = 0;
  try {
    if (!(item instanceof File) || item.size === 0 || item.size > 900_000 || typeof source !== 'string') throw new Error('Invalid upload');
    count = await importOwnerCsv(await item.text(), source);
  } catch {
    redirect('/market-import?status=error');
  }
  redirect(`/market-import?status=success&count=${count}`);
}
