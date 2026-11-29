import 'server-only';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { parseMarketCsv, isEodDateReady } from './validation.mjs';

/** Only the authenticated owner can invoke from a server action.
 * Every batch is atomically inserted or rejected; no historical overwrite. */
export async function importOwnerCsv(csv: string, provenance: string): Promise<number> {
  await requireOwner();
  if (typeof provenance !== 'string' || provenance.length > 1000) throw new Error('Invalid NGX source URL');
  let url: URL;
  try { url = new URL(provenance); } catch { throw new Error('Invalid NGX source URL'); }
  if (url.protocol !== 'https:' || url.hostname !== 'doclib.ngxgroup.com' || url.port || url.username || url.password || url.search || url.hash) throw new Error('Invalid NGX source URL');
  const records = parseMarketCsv(csv);
  if (records.length === 0) throw new Error('No prices found');
  if (records.some(record => !isEodDateReady(record.tradeDate))) throw new Error('End-of-day data is not available yet');
  const db = adminClient();
  const result = await db.rpc('import_market_csv', {p_records: records, p_source_url: url.href});
  if (result.error || typeof result.data !== 'number') throw new Error('Import failed. Check source permissions and data.');
  return result.data;
}
