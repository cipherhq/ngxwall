import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import { Card, PageHeading } from '@/components/market-ui';
import { getOwnerAlerts } from '@/lib/alerts';
import { acknowledgeAlert } from './actions';

async function AlertsPage() {
  const alerts = await getOwnerAlerts();
  refreshReadFailed(alerts===null);
 return <><PageHeading eyebrow="OPERATIONS" title="Alerts" description="Recent operational events." />
    <Card title="Operational alerts">
      {alerts === null ? <p>Alerts are temporarily unavailable.</p> : alerts.length === 0 ? <p>No operational alerts.</p> :
        <ul>{alerts.map(alert => <li key={alert.id}><p>{alert.detail}</p>{alert.paper_summary&&<p>Reasons: {Object.entries(alert.paper_summary.counts).map(([reason,count])=>`${reason==='stale'?'price missing, unverified or stale, or calendar unknown':reason}: ${count}`).join(', ')||'none'} · Top symbols: {alert.paper_summary.top_symbols.join(', ')||'none'}</p>}<small>{new Date(alert.created_at).toLocaleString('en-US', { timeZone: 'Africa/Lagos', timeZoneName: 'short' })}</small>{alert.resolved_at && <span> Resolved</span>}{alert.acknowledged_at ? <span> Acknowledged</span> : <RefreshForm action={acknowledgeAlert}><input type="hidden" name="id" value={alert.id}/><button type="submit">Acknowledge</button></RefreshForm>}</li>)}</ul>}
    </Card>
  </>;
}

export default withRefreshReceipt(AlertsPage,'/alerts');
