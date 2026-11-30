import {Card,PageHeading} from '@/components/market-ui';
import {requireOwner} from '@/lib/auth/session';
import {uploadSetup,setCollectionEnabled,setStripSource} from './actions';
import Link from 'next/link';
import {adminClient} from '@/lib/auth/supabase';
export const dynamic='force-dynamic';
export const maxDuration=60;
export default async function MarketSetup({searchParams}:{searchParams:Promise<{status?:string;collection?:string;strip?:string}>}) {
 await requireOwner();const {status,collection,strip}=await searchParams;
 const stripSources=await adminClient().from('strip_sources').select('id,enabled,stopped,error_category,last_success_at,initial_claim_available').order('id');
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
 </Card><Card title="Official market strip" kicker="Owner only · Private official observations">
 <p>Non-NGX sources check daily at 6:15 p.m. WAT. Enable and check admits each source’s first current-day check immediately, once. NGX indices share the existing daily price attempt and its two retry slots. Auction discount rates remain separate from portfolio return benchmarks.</p>
 {strip==='error'&&<p role="alert">The source setting or initial check could not be completed.</p>}{strip==='saved'&&<p role="status">Source setting saved. Check each source status and alerts for import results.</p>}
 {stripSources.error?<p role="alert">Source settings are unavailable.</p>:stripSources.data.map(source=><div key={source.id}><h3>{{ngx:'NGX indices',nfem:'CBN NFEM',ntb:'CBN 364-day T-bill',nbs:'NBS inflation',eia:'EIA Brent'}[source.id as 'ngx'|'nfem'|'ntb'|'nbs'|'eia']}</h3><p>{source.stopped?'Stopped':source.enabled?'Enabled':'Not activated'} · Last successful check: {source.last_success_at??'Not yet checked'}{source.error_category?' · Update failed':''}</p><form action={setStripSource}><input type="hidden" name="source" value={source.id}/><input type="hidden" name="enabled" value={source.enabled&&!source.stopped?'false':'true'}/><button type="submit">{source.enabled&&!source.stopped?'Stop collection':source.id==='ngx'?'Enable scheduled indices':source.initial_claim_available?'Enable and check':'Resume collection'}</button></form></div>)}
 </Card><Card title="Upload verified data" kicker="Owner only">
 <p className="filter-hint">Instruments CSV header: <code>symbol,name,sector</code>. Use the exact issuer names in the NGX daily summary. Maximum 900 KB per file. <Link href="/market-setup/holidays">Manage trading holidays</Link>.</p>
 {status==='error' && <p role="alert">Upload failed. Check the CSV, source and existing records.</p>}{status==='success' && <p role="status">Verified records saved.</p>}
 <form action={uploadSetup} className="saved-form"><input type="hidden" name="kind" value="instruments"/><label htmlFor="source">Official NGX source URL</label><input id="source" name="source" type="url" maxLength={1000} required/><label htmlFor="setup-file">CSV file</label><input id="setup-file" name="file" type="file" accept=".csv,text/csv" required/><label><input name="verified" type="checkbox" required/> I verified each entry against the source.</label><button type="submit">Save verified data</button></form></Card></>;
}
