/** Select all applicable request categories. Public routes are read-only. */
export function classifyRequest(path, method, hasQuery = false) {
  path = path.replace(/\/+$/, '') || '/';
  const isApi = path === '/api' || path.startsWith('/api/');
  const auth = path === '/auth' || path.startsWith('/auth/') || path === '/login';
  const safe = method === 'GET' || method === 'HEAD';
  const publicPage = path === '/' || ['/news', '/screener', '/stock', '/why', '/forecast', '/about'].some(prefix => path === prefix || path.startsWith(`${prefix}/`)) || path === '/paper' || path === '/paper/race';
  return {
    page: safe && !isApi,
    readApi: safe && isApi,
    search: safe && ((path === '/screener' && hasQuery) || (isApi && (hasQuery || /(?:^|\/)(?:search|filter)(?:\/|$)/i.test(path)))),
    auth,
    write: !safe && !auth,
    api: isApi,
    publicPage: safe && !isApi && !auth && publicPage,
  };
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
