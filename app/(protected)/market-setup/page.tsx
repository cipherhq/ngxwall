import {Card,PageHeading} from '@/components/market-ui';
import {requireOwner} from '@/lib/auth/session';
import {uploadSetup,setCollectionEnabled} from './actions';
import Link from 'next/link';
import {adminClient} from '@/lib/auth/supabase';
export const dynamic='force-dynamic';
export default async function MarketSetup({searchParams}:{searchParams:Promise<{status?:string;collection?:string}>}) {
 await requireOwner();const {status,collection}=await searchParams;
 const flag=await adminClient().rpc('market_ngx_collection_state');
 const valid=!flag.error && ['enabled','draining','stopped'].includes(flag.data);
 const collectionEnabled=valid && flag.data==='enabled';
 return <><PageHeading eyebrow="MARKET DATA" title="Verified market setup" description="Provide verified NGX instrument mappings for automatic imports."/>
 <Card title="Automated NGX collection" kicker="Owner only">
 {!valid ? <p role="alert">Collection status is unavailable.</p> : flag.data==='draining' ? <p role="status">Stopping collection. Waiting for active requests to finish; refresh this page to check.</p> : <p>Automated collection is {collectionEnabled?'on':'off'}.</p>}
 {collection==='error' && <p role="alert">The collection setting could not be saved.</p>}{collection==='saved' && <p role="status">Collection setting saved.</p>}{collection==='draining' && <p role="status">Stop requested. Collection is still stopping.</p>}
 <p>Stop automated collection if NGX objects. Existing prices and CSV uploads remain available.</p>
 <form action={setCollectionEnabled}><input type="hidden" name="enabled" value="false"/><button type="submit">Stop automated collection</button></form>
 {valid && flag.data==='stopped' && <form action={setCollectionEnabled}><input type="hidden" name="enabled" value="true"/><button type="submit">Resume automated collection</button></form>}
 </Card><Card title="Upload verified data" kicker="Owner only">
 <p className="filter-hint">Instruments CSV header: <code>symbol,name,sector</code>. Use the exact issuer names in the NGX daily summary. Maximum 900 KB per file. <Link href="/market-setup/holidays">Manage trading holidays</Link>.</p>
 {status==='error' && <p role="alert">Upload failed. Check the CSV, source and existing records.</p>}{status==='success' && <p role="status">Verified records saved.</p>}
 <form action={uploadSetup} className="saved-form"><input type="hidden" name="kind" value="instruments"/><label htmlFor="source">Official NGX source URL</label><input id="source" name="source" type="url" maxLength={1000} required/><label htmlFor="setup-file">CSV file</label><input id="setup-file" name="file" type="file" accept=".csv,text/csv" required/><label><input name="verified" type="checkbox" required/> I verified each entry against the source.</label><button type="submit">Save verified data</button></form></Card></>;
}
