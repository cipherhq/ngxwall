'use server';

import { revalidatePath } from 'next/cache';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function addMember(form: FormData) {
  await requireOwner();
  const raw = form.get('email');
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (email.length > 254 || !emailPattern.test(email)) throw new Error('Enter a valid email address.');
  const admin = adminClient();
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error || !data.user) throw new Error('Unable to add this account.');
  const { error: allowError } = await admin.from('app_allowlist').insert({ user_id: data.user.id, email, role: 'member' });
  if (allowError) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error('Unable to add this account.');
  }
  const { error: planError } = await admin.from('app_entitlements').insert({ user_id: data.user.id, plan_id: 'founder' });
  if (planError) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error('Unable to add this account.');
  }
  revalidatePath('/users');
}

export async function changeMemberStatus(form: FormData) {
  await requireOwner();
  const id = form.get('user_id');
  const status = form.get('status');
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || (status !== 'active' && status !== 'revoked')) throw new Error('Invalid request.');
  const admin = adminClient();
  const { data, error } = await admin.from('app_allowlist').update(status === 'revoked' ? { status, access_epoch: crypto.randomUUID() } : { status }).eq('user_id', id).eq('role', 'member').select('user_id').maybeSingle();
  if (error || !data) throw new Error('Unable to update this account.');
  if (status === 'revoked') {
    const { error: revokeError } = await admin.from('app_sessions').update({ revoked_at: new Date().toISOString() }).eq('user_id', id).is('revoked_at', null);
    if (revokeError) throw new Error('Account access is blocked, but session cleanup failed.');
  }
  revalidatePath('/users');
}
