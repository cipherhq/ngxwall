'use server';

import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { parseSavedScreen } from './screen-filters.mjs';

export type SavedScreen = {id:string;name:string;filters:Record<string,string>};
/** Service role bypasses RLS, so every query is explicitly scoped to the
 * verified current user. These values are never part of a public cache. */
export async function listSavedScreens(): Promise<SavedScreen[]> {
  const user=await requireUser();
  const result=await adminClient().from('market_saved_screens').select('id,name,filters').eq('user_id',user.id).order('created_at',{ascending:false}).limit(100);
  if (result.error) throw new Error('Unable to load saved screens');
  return (result.data || []).map(row=>({id:row.id,name:row.name,filters:row.filters as Record<string,string>}));
}
export async function saveScreen(formData:FormData): Promise<void> {
  const user=await requireUser();
  const {name,filters}=parseSavedScreen(formData);
  const result=await adminClient().from('market_saved_screens').insert({user_id:user.id,name,filters});
  if (result.error) throw new Error('Unable to save screen');
  revalidatePath('/screens');
}
