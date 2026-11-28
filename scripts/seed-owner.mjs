// Run explicitly after migrations and Google OAuth configuration. Secrets come from
// the environment, never from command-line arguments or source control.
import { createClient } from '@supabase/supabase-js';
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OWNER_EMAIL } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !OWNER_EMAIL) throw new Error('Configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and OWNER_EMAIL.');
const email = OWNER_EMAIL.trim().toLowerCase();
const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const { data: existing, error: existingError } = await admin.from('app_allowlist').select('user_id,email').eq('role', 'owner').maybeSingle();
if (existingError) throw existingError;
if (existing) {
  if (existing.email !== email) throw new Error('A different owner is already configured.');
  console.log('Owner is already configured.');
} else {
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error || !data.user) throw error || new Error('Could not create owner.');
  const id = data.user.id;
  try {
    const { error: e1 } = await admin.from('app_allowlist').insert({ user_id: id, email, role: 'owner' });
    if (e1) throw e1;
    const { error: e2 } = await admin.from('app_entitlements').insert({ user_id: id, plan_id: 'founder' });
    if (e2) throw e2;
  } catch (error) {
    await admin.auth.admin.deleteUser(id);
    throw error;
  }
  console.log('Owner account created.');
}
