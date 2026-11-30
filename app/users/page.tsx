import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { addMember, changeMemberStatus } from './actions';

async function UsersPage() {
  await requireOwner();
  const { data, error } = await adminClient().from('app_allowlist').select('user_id,email,display_name,role,status,last_sign_in').order('created_at');
  if (error) throw new Error('Unable to load users.');
  return <div><h1>Users</h1><RefreshForm action={addMember}><label htmlFor="member-email">Email</label><input id="member-email" name="email" type="email" required maxLength={254}/><button type="submit">Add email</button></RefreshForm><div className="users-list">{data?.map((member) => <article key={member.user_id}><h2>{member.display_name || member.email}</h2><p>{member.email}</p><p>{member.role} · {member.status}</p><p>Last sign-in: {member.last_sign_in ? new Date(member.last_sign_in).toLocaleString('en-US', { timeZone: 'Africa/Lagos' }) : 'Never'}</p>{member.role === 'member' && <RefreshForm action={changeMemberStatus}><input type="hidden" name="user_id" value={member.user_id}/><input type="hidden" name="status" value={member.status === 'active' ? 'revoked' : 'active'}/><button type="submit">{member.status === 'active' ? 'Revoke' : 'Restore'}</button></RefreshForm>}</article>)}</div></div>;
}

export default withRefreshReceipt(UsersPage,'/users');
