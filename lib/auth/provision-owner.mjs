/** Bootstrap the configured owner without accepting an email from a request.
 * Recovery is limited to Auth users bearing our server-controlled marker.
 * No user is deleted on failure: a later attempt can resume safely.
 */
export async function ensureOwner(admin, configuredEmail) {
  const email = typeof configuredEmail === 'string' ? configuredEmail.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Invalid owner configuration');
  async function ownerRow() {
    const { data, error } = await admin.from('app_allowlist').select('user_id,email,role,status').eq('role', 'owner').maybeSingle();
    if (error) throw error;
    if (data && (data.email !== email || data.role !== 'owner' || data.status !== 'active')) throw new Error('Owner configuration conflict');
    return data;
  }
  let owner = await ownerRow();
  if (!owner) {
    // Create with a server-controlled marker so an interrupted bootstrap can
    // identify its own account, without claiming any unrelated existing user.
    const created = await admin.auth.admin.createUser({ email, email_confirm: true, app_metadata: { ngxwall_owner_seed: true } });
    let user = created.data?.user;
    if (created.error || !user) {
      // Another request may have finished while createUser was in flight.
      owner = await ownerRow();
      if (!owner) {
        let found = null;
        for (let page = 1; page <= 100; page++) {
          const result = await admin.auth.admin.listUsers({ page, perPage: 1000 });
          if (result.error) throw result.error;
          const users = result.data?.users;
          if (!users) throw new Error('Cannot inspect bootstrap identity');
          const match = users.find(item => item.email?.toLowerCase() === email);
          if (match) { found = match; break; }
          if (users.length < 1000) break;
        }
        if (!found || found.app_metadata?.ngxwall_owner_seed !== true || !found.email_confirmed_at) throw new Error('Owner account requires manual inspection');
        user = found;
      }
    }
    if (!owner) {
      if (!user?.id) throw new Error('Unable to provision owner');
      const result = await admin.from('app_allowlist').insert({ user_id: user.id, email, role: 'owner', status: 'active' });
      if (result.error) {
        owner = await ownerRow();
        if (!owner || owner.user_id !== user.id) throw result.error;
      } else owner = { user_id: user.id, email, role: 'owner', status: 'active' };
    }
  }
  // Do not overwrite or elevate an existing entitlement. Missing founder grants
  // can result from a partially completed bootstrap and are safe to repair.
  const entitlement = await admin.from('app_entitlements').select('plan_id').eq('user_id', owner.user_id).maybeSingle();
  if (entitlement.error) throw entitlement.error;
  if (entitlement.data && entitlement.data.plan_id !== 'founder') throw new Error('Owner entitlement conflict');
  if (!entitlement.data) {
    const result = await admin.from('app_entitlements').upsert({ user_id: owner.user_id, plan_id: 'founder' }, { onConflict: 'user_id', ignoreDuplicates: true });
    if (result.error) throw result.error;
    const verify = await admin.from('app_entitlements').select('plan_id').eq('user_id', owner.user_id).maybeSingle();
    if (verify.error || verify.data?.plan_id !== 'founder') throw new Error('Unable to verify owner entitlement');
  }
}
