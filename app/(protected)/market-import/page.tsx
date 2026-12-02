import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import { Card, PageHeading } from '@/components/market-ui';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { uploadPrices,refreshRecordedSectors } from './actions';
import Link from 'next/link';
import { manualImportWindowOpen } from '@/lib/market/manual-eod';

export const dynamic = 'force-dynamic';
async function MarketImport({searchParams}:{searchParams:Promise<{status?:string;count?:string}>}) {
  await requireOwner();
  const {status,count} = await searchParams;
  const failures = await adminClient().from('market_import_runs').select('id,observed_at,failure_stage,failure_reason,input_id').eq('status','failed').order('observed_at',{ascending:false}).limit(20);
  const indexFailures = await adminClient().from('market_publication_checks').select('trade_date,slot,started_at,error_category,http_status').in('status',['failed','blocked_source']).order('started_at',{ascending:false}).limit(20);
  const imported = typeof count === 'string' && /^\d{1,5}$/.test(count) ? Number(count) : null;
  return <><PageHeading eyebrow="MARKET DATA" title="Import closing prices" description="Upload an NGX end-of-day CSV when the official import is unavailable."/>
    {manualImportWindowOpen() && <Card title="Authorized manual import" kicker="Owner only"><p>Run the authorized November 27 end-of-day import. Friday&apos;s existing attempt limit applies.</p><RefreshForm action="/api/internal/ngx-eod/manual" method="post"><button type="submit">Run authorized Friday import</button></RefreshForm></Card>}
    <p><Link href="/market-import/history">Historical closing-price backfill</Link></p>
    <Card title="Recent import failures" kicker="Owner only">{failures.error ? <p>Import diagnostics are temporarily unavailable.</p> : failures.data?.length ? <ul>{failures.data.map(failure => <li key={failure.id}><time>{failure.observed_at}</time>: {failure.failure_stage ?? 'unknown'} — {failure.failure_reason ?? 'Reason was not recorded'} ({failure.input_id ?? failure.id})</li>)}</ul> : <p>No import failures recorded.</p>}</Card>
    <Card title="Official index failures" kicker="Owner only">{indexFailures.error ? <p>Index diagnostics are temporarily unavailable.</p> : indexFailures.data?.length ? <ul>{indexFailures.data.map(failure => <li key={`${failure.trade_date}:${failure.slot}`}>{failure.started_at}: publication_index — {failure.error_category ?? 'unknown'} {failure.http_status ?? ''} ({failure.trade_date}:{failure.slot})</li>)}</ul> : <p>No index failures recorded.</p>}</Card>
    <Card title="Recorded sectors" kicker="Owner only"><p className="filter-hint">Apply exact sector sections from the latest verified cached NGX report. No download or price change occurs. Unmapped sections remain Unclassified.</p>{status==='sectors-ready'&&<p role="status">Recorded sector evidence is up to date.</p>}{status==='sectors-error'&&<p role="alert">Sector update could not be confirmed. Refresh this page to check the recorded source evidence.</p>}<RefreshForm action={refreshRecordedSectors}><button type="submit">Refresh recorded sectors</button></RefreshForm></Card>
    <Card title="CSV upload" kicker="Owner only"><p className="filter-hint">Use an official NGX price-list source. Files must be UTF-8 CSV, no larger than 900 KB (900,000 bytes), with this header:</p><p className="csv-header"><code>symbol,name,sector,market,currency,trade_date,close,open,high,low,volume,change_pct,market_cap</code></p><p><Link href="/market-setup">Market setup and trading holidays</Link></p>
      {status === 'error' && <p role="alert" className="form-status">Import failed. Check the CSV and source URL, then try again.</p>}
      {status === 'success' && imported !== null && <p role="status" className="form-status">Imported {imported} price {imported === 1 ? 'record' : 'records'}.</p>}
      <RefreshForm action={uploadPrices} className="saved-form"><label htmlFor="source-url">Official NGX source URL</label><input id="source-url" name="source" type="url" placeholder="https://doclib.ngxgroup.com/..." maxLength={1000} required/><label htmlFor="price-file">CSV file</label><input id="price-file" name="file" type="file" accept=".csv,text/csv" required/><button type="submit">Import prices</button></RefreshForm>
    </Card></>;
}

export default withRefreshReceipt(MarketImport,'/market-import');
