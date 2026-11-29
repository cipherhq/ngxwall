import {Card,PageHeading} from '@/components/market-ui';
import {requireOwner} from '@/lib/auth/session';
import {uploadSetup} from './actions';
export const dynamic='force-dynamic';
export default async function MarketSetup({searchParams}:{searchParams:Promise<{status?:string}>}) {
 await requireOwner();const {status}=await searchParams;
 return <><PageHeading eyebrow="MARKET DATA" title="Verified market setup" description="Provide verified NGX instrument mappings and a trading calendar before automatic imports."/>
 <Card title="Upload verified data" kicker="Owner only">
 <p className="filter-hint">Instruments CSV header: <code>symbol,name,sector</code>. Use the exact issuer names in the NGX daily summary. Calendar CSV header: <code>date,is_trading_day</code>; include every calendar day, including holidays and weekends, using true or false. Maximum 900 KB per file.</p>
 {status==='error' && <p role="alert">Upload failed. Check the CSV, source and existing records.</p>}{status==='success' && <p role="status">Verified records saved.</p>}
 <form action={uploadSetup} className="saved-form"><label htmlFor="kind">Data type</label><select id="kind" name="kind"><option value="instruments">Instrument mappings</option><option value="calendar">Trading calendar</option></select><label htmlFor="source">Official NGX source URL</label><input id="source" name="source" type="url" maxLength={1000} required/><label htmlFor="setup-file">CSV file</label><input id="setup-file" name="file" type="file" accept=".csv,text/csv" required/><label><input name="verified" type="checkbox" required/> I verified each entry against the source.</label><button type="submit">Save verified data</button></form></Card></>;
}
