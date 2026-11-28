'use server';

import { revalidatePath } from 'next/cache';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { normalizeMemberEmail } from '@/lib/auth/validation.mjs';

export async function addMember(form: FormData) {
  await requireOwner();
  const email = normalizeMemberEmail(form.get('email'));
  if (!email) throw new Error('Enter a valid email address.');
  const admin = adminClient();
  // The unique insert serializes competing requests for this address. Never
  // remove a pre-existing permit: it could belong to another operation.
  const operationId = crypto.randomUUID();
  let permitError;
  try {
    ({ error: permitError } = await admin.from('app_signup_permits').insert({ email, operation_id: operationId }));
  } catch {
    // A transport failure may have committed. Do not remove a row whose
    // ownership cannot be established; require operator inspection.
    throw new Error('Unable to add this account. Check signup permit cleanup before retrying.');
  }
  if (permitError) throw new Error('Unable to add this account. Check signup permit cleanup before retrying.');
  let createdUserId: string | undefined;
  let completed = false;
  let cleanupFailed = false;
  let confirmedUserDeleted = false;
  try {
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error || !data.user || data.user.email?.toLowerCase() !== email) throw new Error('Unable to add this account.');
    // Only a confirmed successful create response authorizes deleting a user.
    createdUserId = data.user.id;
    // The trigger consumed the initial permit in the Auth transaction. A new
    // permit with our operation ID fences application access while provisioning.
    const { error: fenceError } = await admin.from('app_signup_permits').insert({ email, operation_id: operationId });
    if (fenceError) throw new Error('Unable to add this account.');
    const { error: allowError } = await admin.from('app_allowlist').insert({ user_id: createdUserId, email, role: 'member', status: 'revoked' });
    if (allowError) throw new Error('Unable to add this account.');
    const { error: planError } = await admin.from('app_entitlements').insert({ user_id: createdUserId, plan_id: 'founder' });
    if (planError) throw new Error('Unable to add this account.');
    const { data: activated, error: activateError } = await admin.from('app_allowlist').update({ status: 'active' }).eq('user_id', createdUserId).eq('status', 'revoked').select('user_id').maybeSingle();
    if (activateError || !activated) throw new Error('Unable to add this account.');
    completed = true;
  } finally {
    if (!completed && createdUserId) {
      try {
        const { error } = await admin.auth.admin.deleteUser(createdUserId);
        cleanupFailed ||= Boolean(error);
        confirmedUserDeleted = !error;
      } catch { cleanupFailed = true; }
    }
    // If rollback of a known Auth identity is uncertain, retain its fence.
    // A member with any permit is denied by the per-request authorization gate.
    if (completed || !createdUserId || confirmedUserDeleted) {
      try {
        const { error } = await admin.from('app_signup_permits').delete().eq('email', email).eq('operation_id', operationId);
        cleanupFailed ||= Boolean(error);
      } catch { cleanupFailed = true; }
    }
    if (cleanupFailed) throw new Error('Unable to add this account. Check signup permit cleanup before retrying.');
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
