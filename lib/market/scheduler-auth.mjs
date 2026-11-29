import { createHash, timingSafeEqual } from 'node:crypto';
/** Fixed-length digest comparison; reject absent/weak server secret and never
 * trust a client header as identity. */
export function isSchedulerAuthorized(header, secret) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
  const candidate=header.slice(7);
  if (!candidate || candidate.length>1024) return false;
  return timingSafeEqual(createHash('sha256').update(candidate).digest(),createHash('sha256').update(secret).digest());
}
