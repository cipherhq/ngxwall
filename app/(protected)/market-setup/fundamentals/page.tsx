import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import Link from 'next/link';
import {requireOwner} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {Card,PageHeading} from '@/components/market-ui';
import {watDate} from '@/lib/market/validation.mjs';
import {safeSourceUrl} from '@/lib/rules/policy.mjs';
import {saveFundamental} from './actions';
async function Fundamentals({searchParams}:{searchParams:Promise<{state?:string}>}){
 await requireOwner();const params=await searchParams;const r=await adminClient().from('market_fundamental_snapshots').select('id,symbol,pe,dividend_yield,as_of,source_url,created_at').order('created_at',{ascending:false}).order('id',{ascending:false}).limit(30);
 refreshReadFailed(Boolean(r.error));
 return <><PageHeading eyebrow="OWNER OPERATIONS" title="Sourced fundamentals" description="Owner-entered assertions with source and as-of provenance."/>{params.state&&<p role="status" className="status-banner">{params.state==='saved'?'Fundamental snapshot saved.':'Snapshot could not be saved. Check the symbol, values, date and source.'}</p>}<div className="two-column"><Card title="Append a snapshot" kicker="No source is fetched by this form"><RefreshForm action={saveFundamental} className="rule-form"><label>NGX stock symbol<input name="symbol" pattern="[A-Z0-9][A-Z0-9.-]{0,19}" maxLength={20} required/></label><label>P/E (positive earnings only)<input name="pe" type="number" min="0.0001" max="100000" step="0.0001" required/></label><label>Dividend yield (%)<input name="dividendYield" type="number" min="0" max="100000" step="0.0001" required/></label><label>As-of date<input name="asOf" type="date" max={watDate()} required/></label><label>Original HTTPS source URL<input name="sourceUrl" type="url" maxLength={2048} required/></label><label><input name="asserted" type="checkbox" value="yes" required/> I checked these values against the dated source.</label><button type="submit">Save sourced snapshot</button></RefreshForm><p className="filter-hint">NGX / NGN only. Snapshots are immutable. A correction appends a new record; the latest as-of date, then recorded time and ID, determines the current input. Owner assertions are not independently verified provider data. Inputs older than 180 days do not score.</p></Card><Card title="Snapshot history" kicker="Latest 30 records">{r.error?<p>Fundamental history is temporarily unavailable.</p>:r.data?.length?<div className="rule-history">{r.data.map(v=>{let url:string|null=null;try{url=safeSourceUrl(v.source_url);}catch{}return <article key={v.id}><h3>{v.symbol} · {v.as_of}</h3><p>P/E {v.pe} · Dividend yield {v.dividend_yield}%</p><p className="source-note">Owner assertion · Recorded {new Date(v.created_at).toLocaleString('en-US',{timeZone:'Africa/Lagos'})} WAT</p>{url&&<a className="text-link" href={url} target="_blank" rel="noopener noreferrer">Original source (opens in a new tab)</a>}</article>;})}</div>:<p>No owner-entered snapshots yet. P/E and dividend yield remain unavailable until sourced values are supplied.</p>}</Card></div><Link className="text-link" href="/rules">Back to Rules →</Link></>;
}

export default withRefreshReceipt(Fundamentals,'/market-setup/fundamentals');
