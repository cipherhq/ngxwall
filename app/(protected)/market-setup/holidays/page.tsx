import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import { Card, PageHeading } from '@/components/market-ui';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { updateHoliday } from './actions';

export const dynamic = 'force-dynamic';
type Holiday = { holiday_date: string; name: string; source_urls: string[]; source_status: string; baseline_closed: boolean; owner_override: boolean | null; owner_note: string | null };
async function Holidays({searchParams}:{searchParams:Promise<{status?:string}>}) {
  await requireOwner();
  const {status}=await searchParams;
  const {data,error}=await adminClient().from('market_holidays').select('holiday_date,name,source_urls,source_status,baseline_closed,owner_override,owner_note').order('holiday_date');
  const holidays = (data ?? []) as Holiday[];
  refreshReadFailed(Boolean(error));
 return <><PageHeading eyebrow="MARKET DATA" title="Trading holidays" description="Weekdays are trading days unless a holiday or closure is recorded. Dates marked provisional may change when official announcements are made."/>
    <Card title="Add or update a date" kicker="Owner only">
      {status==='error' && <p role="alert">The calendar could not be updated. Check the date and note.</p>}{status==='success' && <p role="status">Calendar updated.</p>}
      <RefreshForm action={updateHoliday} className="saved-form"><label htmlFor="holiday-date">Date</label><input id="holiday-date" type="date" name="date" min="2026-01-01" max="2027-12-31" required/><label htmlFor="holiday-state">Market status</label><select id="holiday-state" name="state"><option value="closed">Closed</option><option value="open">Open on a weekday</option></select><label htmlFor="holiday-note">Reason or source</label><input id="holiday-note" name="note" maxLength={500} required/><button type="submit">Save date</button></RefreshForm>
    </Card>
    <Card title="Recorded dates" kicker="Official sources and owner edits">{error ? <p role="alert">Calendar is unavailable.</p> : holidays.length===0 ? <p>No holidays recorded.</p> : <div className="table-scroll"><table><thead><tr><th>Date</th><th>Holiday</th><th>Status</th><th>Source and owner note</th></tr></thead><tbody>{holidays.map(h=><tr key={h.holiday_date}><td>{h.holiday_date}</td><td>{h.name}</td><td>{(h.owner_override ?? h.baseline_closed) ? 'Closed' : 'Open on a weekday'} · {h.source_status}</td><td>{h.source_urls.join(' · ')}{h.owner_note ? ` · Owner: ${h.owner_note}` : ''}</td></tr>)}</tbody></table></div>}</Card>
  </>;
}

export default withRefreshReceipt(Holidays,'/market-setup/holidays');
