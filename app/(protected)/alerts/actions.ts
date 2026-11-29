'use server';
import { revalidatePath } from 'next/cache';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';

export async function acknowledgeAlert(form:FormData) {
  await requireOwner();
  const id=form.get('id');
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new Error('Invalid alert');
  const {error}=await adminClient().from('app_operational_alerts').update({acknowledged_at:new Date().toISOString()}).eq('id',id).is('acknowledged_at',null);
  if (error) throw new Error('Unable to acknowledge alert');
  revalidatePath('/'); revalidatePath('/alerts');
}
