import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import Link from 'next/link';
import { unstable_noStore as noStore } from 'next/cache';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { Card,PageHeading } from '@/components/market-ui';
import { HistoryCoordinator } from '@/components/history-coordinator';
import { historyOwnerProgress } from '@/lib/market/history-progress';
export const dynamic='force-dynamic';
async function HistoryImport({searchParams}:{searchParams:Promise<{status?:string}>}) {
 await requireOwner();noStore();
 const db=adminClient();
 const [run,targets,params]=await Promise.all([
  db.from('market_history_run').select('id,cutoff_date,created_at').maybeSingle(),
  db.from('market_history_targets').select('trade_date,status,step,summary_attempts,shares_attempts,due_at,reason,row_count').order('trade_date'),
  searchParams,
 ]);
 const unavailable=Boolean(run.error || targets.error);
 const rows=targets.data||[];
 const done=rows.filter(x=>['loaded','skipped'].includes(x.status)).length;
 const missing=rows.filter(x=>x.status==='missing');
 const pending=rows.filter(x=>['pending','running'].includes(x.status));
 const progress=!unavailable && run.data ? await historyOwnerProgress().catch(()=>null) : null;
 refreshReadFailed(unavailable || (Boolean(run.data) && !progress));
 return <><PageHeading eyebrow="MARKET DATA" title="Historical closing prices" description="One-time official NGX backfill for the latest 60 completed trading sessions."/>
  <Card title="Owner-authorized backfill" kicker="Owner only">
   <p>Source: NGX, end of day. Requests share a global 10-second minimum interval with daily collection. Historical imports do not activate trading or reports.</p>
   {(unavailable || params.status==='unavailable') && <p role="alert">History operations are unavailable. No completion is assumed. Check setup and try again.</p>}
   {params.status==='recovered' && <p role="status">The documented name conflict was recovered from cached evidence. Resume to import the saved date.</p>}
   {params.status==='not_recovered' && <p role="status">This date could not be recovered. Its saved state and request limits are unchanged.</p>}
   {!unavailable && !run.data && <RefreshForm action="/api/internal/ngx-history/owner" method="post"><input type="hidden" name="action" value="start"/><button type="submit">Start authorized backfill</button></RefreshForm>}
   {!unavailable && run.data && <><p role="status">{done} of {rows.length} sessions verified or skipped with complete proof; {missing.length} missing; {pending.length} unfinished. Cutoff: {run.data.cutoff_date}.</p>
    {pending.length>0 ? <><p>Resume performs one bounded step. Retry after the due time; progress survives closed pages and restarted jobs.</p><RefreshForm action="/api/internal/ngx-history/owner" method="post"><input type="hidden" name="action" value="resume"/><button type="submit">Resume next history step</button></RefreshForm></> : <p>{missing.length?'Completed with missing sessions. Use the CSV fallback below.':'Backfill complete.'}</p>}
    {progress && <HistoryCoordinator initialProgress={progress}/>}
    <div className="table-scroll"><table><caption>Historical import progress, oldest first</caption><thead><tr><th scope="col">Session</th><th scope="col">Status</th><th scope="col">Step</th><th scope="col">Requests</th><th scope="col">Next due</th><th scope="col">Reason</th></tr></thead><tbody>{rows.map(row=><tr key={row.trade_date}><td>{row.trade_date}</td><td>{row.status}</td><td>{row.step}</td><td>{row.summary_attempts+row.shares_attempts}</td><td>{['pending','running'].includes(row.status)?row.due_at:'—'}</td><td>{row.reason||'—'}</td></tr>)}</tbody></table></div>
    {missing.length>0 && <><p>Missing-date CSV fallback list:</p><pre>{'trade_date,reason\n'+missing.map(x=>`${x.trade_date},${x.reason||'unavailable'}`).join('\n')}</pre></>}
    {missing.filter(x=>x.reason==='historical_conflict' && x.step==='import').map(row=><RefreshForm key={row.trade_date} action="/api/internal/ngx-history/owner" method="post"><input type="hidden" name="action" value="recover"/><input type="hidden" name="date" value={row.trade_date}/><button type="submit">Recover documented name conflict for {row.trade_date}</button><p>Uses existing cached files only. Other conflicts remain missing.</p></RefreshForm>)}
   </>}
   <p><Link href="/market-import">Upload an official price CSV</Link> · <Link href="/market-setup/holidays">Review trading holidays</Link></p>
  </Card></>;
}

export default withRefreshReceipt(HistoryImport,'/market-import/history');
