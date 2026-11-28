/** Normalize a member address, returning null for invalid input. */
export function normalizeMemberEmail(input) {
  if (typeof input !== 'string') return null;
  const email = input.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Derive the callback origin from trusted deployment configuration. */
export function deploymentOrigin(env) {
  if (env.VERCEL_ENV === 'production') return 'https://ngxwall.vercel.app';
  if (env.VERCEL_ENV === 'preview' && env.VERCEL_URL && /^[a-z0-9-]+\.vercel\.app$/i.test(env.VERCEL_URL)) return `https://${env.VERCEL_URL}`;
  if (env.NODE_ENV !== 'production' && !env.VERCEL_ENV) return 'http://localhost:3000';
  throw new Error('Missing approved deployment origin');
}
