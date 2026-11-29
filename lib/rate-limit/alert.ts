import { emitAlert } from '@/lib/alerts';

// Throttle within one instance to avoid a flood while protection is down.
let nextAttempt = 0;
export async function alertOwnerOfProtectionFailure(): Promise<void> {
  const now = Date.now();
  if (now < nextAttempt) return;
  nextAttempt = now + 60_000;
  await emitAlert({ kind: 'protection_unavailable', detail: 'Authentication or write protection is unavailable.' });
}
