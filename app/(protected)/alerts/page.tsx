import { Card, PageHeading } from '@/components/market-ui';
import { getOwnerAlerts } from '@/lib/alerts';

export default async function AlertsPage() {
  const alerts = await getOwnerAlerts();
  return <><PageHeading eyebrow="OPERATIONS" title="Alerts" description="Recent operational events." />
    <Card title="Operational alerts">
      {alerts === null ? <p>Alerts are temporarily unavailable.</p> : alerts.length === 0 ? <p>No operational alerts.</p> :
        <ul>{alerts.map(alert => <li key={alert.id}><p>{alert.detail}</p><small>{new Date(alert.created_at).toLocaleString('en-US', { timeZone: 'Africa/Lagos', timeZoneName: 'short' })}</small></li>)}</ul>}
    </Card>
  </>;
}
