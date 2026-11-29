import { Card, Empty, PageHeading, SectionLink } from '@/components/market-ui';
import { getPublicMarket } from '@/lib/market/queries';
import { getOwnerAlerts, hasOperationalAlert } from '@/lib/alerts';
import { requireUser } from '@/lib/auth/session';
import { detectMissedRuns } from '@/lib/market/missed-run';
const indicators = ['NGX ASI', 'NGX 30', 'USD / NGN', 'T-bill', 'Inflation', 'Brent'];
export default async function Wall() {
  const user = await requireUser();
  if (user.role === 'owner') await detectMissedRuns();
  const [market, indicator, ownerAlerts] = await Promise.all([getPublicMarket(), hasOperationalAlert(), user.role === 'owner' ? getOwnerAlerts() : Promise.resolve(null)]);
  const sectors=[...new Set(market.prices.map(p=>p.sector).filter((s):s is string=>Boolean(s)))].sort();
  return <><PageHeading eyebrow="YOUR MARKET, CLEARER" title="The Wall" description="Your market at a glance."/>
    {(indicator || market.latestImportFailed) && <div className="status-banner" role="status">{user.role === 'owner' ? <>{market.latestImportFailed ? 'The latest price import failed. Showing the last available data.' : ownerAlerts?.find(alert=>!alert.acknowledged_at)?.detail ?? 'An operational event needs attention.'} <SectionLink href="/alerts">View alerts</SectionLink></> : 'An operational event needs attention.'}</div>}
    <div className="market-strip" aria-label="Market indicators">{indicators.map(name => <div className="market-cell" key={name}><span>{name}</span><strong>—</strong></div>)}</div>
    {!market.prices.length && <p className="price-unavailable">Price unavailable. Last known date unavailable.</p>}
    <div className="wall-grid"><div className="stack"><Card title="The brief" kicker="What matters to the market today"><Empty what="A brief of market developments" source="news and market sources are"/><SectionLink href="/forecast">View forecast</SectionLink></Card>
    <Card title="Sector heatmap" kicker="The market by sector">{market.prices.length ? <><p className="source-note">Source: NGX, end of day</p>{sectors.map(sector=><section className="heatmap-sector" key={sector}><h3>{sector}</h3><div className="heatmap-grid">{market.prices.filter(p=>p.sector===sector).map(p=><div className={`heatmap-cell ${p.changePct!==null && p.changePct>0 ? 'move-up' : p.changePct!==null && p.changePct<0 ? 'move-down' : ''}`} key={p.symbol}><strong>{p.symbol}</strong><span>₦{p.price.toLocaleString('en-US', {minimumFractionDigits:2,maximumFractionDigits:2})}</span><small>{p.asOfLabel} {p.stale && <span className="stale-badge">Stale</span>}</small></div>)}</div></section>)}</> : <Empty what="Sector moves" source="NGX prices are"/>}</Card></div>
    <div className="stack"><Card title="Top ideas" kicker="Research informed by market data"><Empty what="Stock ideas and their supporting evidence" source="market and news sources are"/><SectionLink href="/screener">Explore screener</SectionLink></Card><Card title="Latest news" kicker="Developments worth following"><Empty what="Recent market stories" source="news sources are"/><SectionLink href="/news">View all news</SectionLink></Card><Card title="AI paper account" kicker="Simulation, dummy money"><Empty what="The shared AI account and its performance" source="the paper trading engine is"/><SectionLink href="/paper">View AI account</SectionLink></Card></div></div>
  </>;
}
