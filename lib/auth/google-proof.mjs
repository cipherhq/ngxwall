/** Verify the OAuth access token with Google, and bind its subject to the
 * Google identity returned by Supabase's verified getUser response. Never log
 * the provider token. A missing token, unavailable Google, redirect, or
 * unexpected response fails closed. */
export async function verifyGoogleProof(token, user, fetcher = fetch) {
  if (typeof token !== 'string' || !token || !user?.id || !user.email || !Array.isArray(user.identities)) return false;
  try {
    const response = await fetcher('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const info = await response.json();
    if (typeof info.sub !== 'string' || !info.sub || typeof info.email !== 'string' || info.email_verified !== true || info.email.toLowerCase() !== user.email.toLowerCase()) return false;
    return user.identities.some(identity => identity.provider === 'google' && identity.user_id === user.id && identity.identity_data?.sub === info.sub);
  } catch { return false; }
}
export function isOAuthSession(claims) {
  return Array.isArray(claims?.amr) && claims.amr.some(entry => entry?.method === 'oauth');
}

/** Only accept a project whose public Auth settings explicitly disable signup
 * and expose Google as the only OAuth provider. */
export function googleOnlySettings(settings) {
  if (!settings || settings.disable_signup !== true || !settings.external || typeof settings.external !== 'object' || Array.isArray(settings.external) || settings.external.google !== true) return false;
  return Object.entries(settings.external).every(([name, value]) => {
    if (name === 'google') return value === true;
    if (name === 'email' || name === 'phone' || name === 'anonymous') return typeof value === 'boolean';
    return value === false;
  });
}
export async function verifyGoogleOnlySettings(url, key, fetcher = fetch) {
  if (!url || !key) return false;
  try {
    const base = new URL(url);
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) return false;
    const response = await fetcher(new URL('/auth/v1/settings', base), { headers: { apikey: key }, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000) });
    return response.ok && googleOnlySettings(await response.json());
  } catch { return false; }
}
