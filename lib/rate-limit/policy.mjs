/** Limit authentication and writes; regular private reads are not rate limited. */
export function classifyRequest(path, method) {
  path = path.replace(/\/+$/, '') || '/';
  const isApi = path === '/api' || path.startsWith('/api/');
  const auth = path === '/auth' || path.startsWith('/auth/') || path === '/login';
  const safe = method === 'GET' || method === 'HEAD';
  return { page:false, readApi:false, search:false, auth, write:!safe && !auth, api:isApi, publicPage:false };
}

/** Strict literal IP only: never parse user-controlled forwarded chains. */
export function platformIp(headers, isVercel, isIP) {
  if (!isVercel) return null;
  const value = headers.get('x-vercel-forwarded-for');
  return value && value === value.trim() && isIP(value) ? value : null;
}

export function denialBody(retryAfter) {
  return { error: 'rate_limited', retry_after: retryAfter };
}
