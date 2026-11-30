import {refreshReadFailed} from '@/lib/refresh/read-state';
import {RefreshForm} from '@/components/auto-refresh';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {Card,PageHeading} from '@/components/market-ui';
import {requireOwner} from '@/lib/auth/session';
import {uploadSetup,setCollectionEnabled,setStripSource,loadInitialIndices,recoverInitialIndices,startNbsVerification,finalizeNbsVerification} from './actions';
import Link from 'next/link';
import {adminClient} from '@/lib/auth/supabase';
import {watDate} from '@/lib/market/validation.mjs';
export const dynamic='force-dynamic';
export const maxDuration=60;
async function readNbsVerificationState(){
 const [failedNbs,nbsPermit,nbsOutcome,nbsPriorFailure]=await Promise.all([
  adminClient().from('strip_jobs').select('status').eq('source_id','nbs').eq('job_date',watDate()).maybeSingle(),
  adminClient().from('strip_nbs_verification').select('status,verification_day,deadline_at').maybeSingle(),
  adminClient().from('strip_nbs_verification_audits').select('outcome,completed_at').maybeSingle(),
  adminClient().from('strip_jobs').select('job_date').eq('source_id','nbs').eq('status','failed').order('job_date',{ascending:false}).limit(1).maybeSingle()
 ]);
 // Request-time status is loaded with server data; render consumes this snapshot.
 return {failedNbs,nbsPermit,nbsOutcome,nbsPriorFailure,readAt:Date.now()};
}
async function MarketSetup({searchParams}:{searchParams:Promise<{status?:string;collection?:string;strip?:string;bootstrap?:string;recovery?:string;nbsVerification?:string}>}) {
 const user=await requireOwner();const {status,collection,strip,bootstrap,recovery,nbsVerification}=await searchParams;
 const initial=await adminClient().from('strip_ngx_bootstrap').select('trade_date,status,requests_used').maybeSingle();
 const savedRecovery=await adminClient().from('strip_ngx_recovery_audits').select('trade_date').maybeSingle();
 const recoveryProof=await adminClient().rpc('strip_ngx_recovery_snapshot',{p_actor:user.id});
 const {failedNbs,nbsPermit,nbsOutcome,nbsPriorFailure,readAt}=await readNbsVerificationState();
 const stripSources=await adminClient().from('strip_sources').select('id,enabled,stopped,error_category,last_success_at,initial_claim_available,backoff_until').order('id');
 const flag=await adminClient().rpc('market_ngx_collection_state');
 const valid=!flag.error && ['enabled','draining','stopped'].includes(flag.data);
 const collectionEnabled=valid && flag.data==='enabled';
 const indexSource=stripSources.data?.find(source=>source.id==='ngx');
 const initialFailed=initial.data?.status==='failed'&&initial.data.requests_used===1;
 const recovered=!savedRecovery.error&&Boolean(savedRecovery.data);
 const canRecover=!recoveryProof.error&&Array.isArray(recoveryProof.data)&&recoveryProof.data.length===1&&!recovered;
 const nbsSource=stripSources.data?.find(source=>source.id==='nbs');
 const verificationSuccessToday=nbsOutcome.data?.outcome==='success'&&nbsPermit.data?.verification_day===watDate();
 const canVerifyNbs=!nbsPermit.error&&!nbsPermit.data&&!nbsOutcome.error&&!nbsPriorFailure.error&&Boolean(nbsPriorFailure.data)&&nbsSource?.stopped===true&&!nbsSource.enabled&&!nbsSource.initial_claim_available&&(!nbsSource.backoff_until||Date.parse(nbsSource.backoff_until)<=readAt);
 const verificationRunning=nbsPermit.data?.status==='running'&&!nbsOutcome.data;
 const verificationExpired=verificationRunning&&Date.parse(nbsPermit.data!.deadline_at)<=readAt;
 const canLoadIndices=collectionEnabled&&indexSource?.enabled===true&&!indexSource.stopped;
 refreshReadFailed(!valid || Boolean(initial.error || savedRecovery.error || recoveryProof.error || stripSources.error || failedNbs.error || nbsPermit.error || nbsOutcome.error || nbsPriorFailure.error));
 return <><PageHeading eyebrow="MARKET DATA" title="Verified market setup" description="Provide verified NGX instrument mappings for automatic imports."/>
 <Card title="Automated NGX collection" kicker="Owner only">
 {!valid ? <p role="alert">Collection status is unavailable.</p> : flag.data==='draining' ? <p role="status">Stopping collection. Waiting for active requests to finish; refresh this page to check.</p> : <p>Automated collection is {collectionEnabled?'on':'off'}.</p>}
 {collection==='error' && <p role="alert">The collection setting could not be saved.</p>}{collection==='saved' && <p role="status">Collection setting saved.</p>}{collection==='draining' && <p role="status">Stop requested. Collection is still stopping.</p>}
 <p>Stop automated collection if NGX objects. Existing prices and CSV uploads remain available.</p>
 <RefreshForm action={setCollectionEnabled}><input type="hidden" name="enabled" value="false"/><button type="submit">Stop automated collection</button></RefreshForm>
 {valid && flag.data==='stopped' && <RefreshForm action={setCollectionEnabled}><input type="hidden" name="enabled" value="true"/><button type="submit">Resume automated collection</button></RefreshForm>}
 </Card><Card title="Official market strip" kicker="Owner only · Private official observations">
 <p>Non-NGX sources check daily at 6:15 p.m. WAT. Enable and check admits each source’s first current-day check immediately, once. NGX indices share the existing daily price attempt and its two retry slots. Auction discount rates remain separate from portfolio return benchmarks.</p>
 {strip==='error'&&<p role="alert">The source setting or initial check could not be completed.</p>}{strip==='saved'&&<p role="status">Source setting saved. Check each source status and alerts for import results.</p>}
 {stripSources.error?<p role="alert">Source settings are unavailable.</p>:stripSources.data.map(source=><div key={source.id}><h3>{{ngx:'NGX indices',nfem:'CBN NFEM',ntb:'CBN 364-day T-bill',nbs:'NBS inflation',eia:'EIA Brent'}[source.id as 'ngx'|'nfem'|'ntb'|'nbs'|'eia']}</h3><p>{source.stopped?'Stopped':source.enabled?'Enabled':'Not activated'} · Last successful check: {source.last_success_at??'Not yet checked'}{source.error_category?' · Update failed':''}</p>{source.id==='nbs'&&failedNbs.data?.status==='failed'&&!verificationSuccessToday&&source.stopped&&<p>The failed daily check cannot retry today. Resume on a later WAT day.</p>}{source.id==='ngx'&&initialFailed&&!recovered&&<p>Verify the saved initial indices before resuming scheduled collection.</p>}<RefreshForm action={setStripSource}><input type="hidden" name="source" value={source.id}/><input type="hidden" name="enabled" value={source.enabled&&!source.stopped?'false':'true'}/><button type="submit" disabled={!(source.enabled&&!source.stopped)&&((source.id==='ngx'&&initialFailed&&!recovered)||(source.id==='nbs'&&((failedNbs.data?.status==='failed'&&!verificationSuccessToday)||verificationRunning||(nbsPermit.data?.verification_day===watDate()&&nbsOutcome.data?.outcome!=='success'))))}>{source.enabled&&!source.stopped?'Stop collection':source.id==='ngx'?'Enable scheduled indices':source.initial_claim_available?'Enable and check':'Resume collection'}</button></RefreshForm></div>)}
 {recovery==='success'&&<p role="status">Saved official indices verified. Collection remains stopped until explicitly resumed.</p>}{recovery==='unavailable'&&<p role="status">Saved index recovery is unavailable. No new source request was made.</p>}
 {savedRecovery.data&&<p>Saved initial session verified: {savedRecovery.data.trade_date}. The original failed source attempt remains in history.</p>}
 {canRecover&&<RefreshForm action={recoverInitialIndices}><p>Process the exact saved initial document without another source request. Collection stays stopped.</p><button type="submit">Recover saved initial indices</button></RefreshForm>}
 <h3>One-time NBS postrepair verification</h3><p>This separate owner-started check may request the fixed official robots policy, catalog and one release once. It does not retry or reset the failed regular daily job. Collection stays stopped afterward.</p>
 {nbsVerification==='success'&&<p role="status">The actual official NBS release was verified. Collection remains stopped until explicitly resumed for future ordinary days.</p>}{nbsVerification==='failed'&&<p role="alert">The one-time NBS verification did not produce a verified observation. No verification retry is authorized.</p>}{nbsVerification==='unavailable'&&<p role="status">The one-time verification is unavailable. Check its saved status; do not repeat source requests.</p>}
 {nbsPermit.error||nbsOutcome.error?<p>Verification status is unavailable.</p>:nbsOutcome.data?<p>Saved verification outcome: {nbsOutcome.data.outcome} at {nbsOutcome.data.completed_at}. No further verification request is available.</p>:verificationRunning?<><p>{verificationExpired?'The verification invocation expired. Saved evidence remains private; no HTTP continuation is available.':'Verification is running under its original deadline.'}</p><RefreshForm action={setStripSource}><input type="hidden" name="source" value="nbs"/><input type="hidden" name="enabled" value="false"/><button type="submit">Stop verification</button></RefreshForm>{verificationExpired&&<RefreshForm action={finalizeNbsVerification}><button type="submit">Finalize expired verification</button></RefreshForm>}</>:<RefreshForm action={startNbsVerification}><button type="submit" disabled={!canVerifyNbs}>Run one-time NBS verification</button></RefreshForm>}
 <h3>Initial NGX indices</h3><p>Load the latest completed session once. The request shares NGX collection controls and cannot retry a failed source request.</p>
 {bootstrap==='success'&&<p role="status">Initial official indices verified.</p>}{bootstrap==='failed'&&<p role="alert">The initial source check failed. No bootstrap retry is authorized. Check owner alerts.</p>}{(bootstrap==='deferred'||bootstrap==='unavailable')&&<p role="status">The initial check is waiting or temporarily unavailable. Check again shortly.</p>}
 {initial.error?<p role="alert">Initial index status is unavailable.</p>:initial.data?.status==='success'?<p>Initial session verified: {initial.data.trade_date}.</p>:initial.data?.status==='failed'?<p>The one-time initial request has ended. No retry is authorized.</p>:<RefreshForm action={loadInitialIndices}>{!canLoadIndices&&<p>Enable NGX collection and the indices source before loading the initial session.</p>}<button type="submit" disabled={!canLoadIndices}>{initial.data?'Continue initial check':'Load initial indices once'}</button></RefreshForm>}
 </Card><Card title="Upload verified data" kicker="Owner only">
 <p className="filter-hint">Instruments CSV header: <code>symbol,name,sector</code>. Use the exact issuer names in the NGX daily summary. Maximum 900 KB per file. <Link href="/market-setup/holidays">Manage trading holidays</Link>.</p>
 {status==='error' && <p role="alert">Upload failed. Check the CSV, source and existing records.</p>}{status==='success' && <p role="status">Verified records saved.</p>}
 <RefreshForm action={uploadSetup} className="saved-form"><input type="hidden" name="kind" value="instruments"/><label htmlFor="source">Official NGX source URL</label><input id="source" name="source" type="url" maxLength={1000} required/><label htmlFor="setup-file">CSV file</label><input id="setup-file" name="file" type="file" accept=".csv,text/csv" required/><label><input name="verified" type="checkbox" required/> I verified each entry against the source.</label><button type="submit">Save verified data</button></RefreshForm></Card></>;
}

export default withRefreshReceipt(MarketSetup,'/market-setup');
