// Best-effort outage alert. Resend idempotency limits duplicate sends across
// instances within a five-minute UTC window; delivery is not guaranteed.
let nextAttempt = 0;
export async function alertOwnerOfProtectionFailure(): Promise<void> {
  const now = Date.now();
  if (now < nextAttempt) return;
  nextAttempt = now + 60_000;
  const key = process.env.RESEND_API_KEY;
  const from = process.env.ALERT_FROM_ADDRESS;
  const to = process.env.OWNER_EMAIL;
  if (!key || !from || !to) {
    console.error('Protection alert delivery is not configured');
    return;
  }
  try {
    const result = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `ngxwall-protection-${Math.floor(now / 300_000)}` },
      body: JSON.stringify({ from, to: [to], subject: 'ngxwall protection unavailable', text: 'The authentication or write protection service is unavailable. Check the application and infrastructure logs.' }),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(1500),
    });
    if (!result.ok) console.error('Protection alert delivery failed');
  } catch { console.error('Protection alert delivery failed'); }
}
