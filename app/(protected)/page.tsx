import { Card, Empty, PageHeading, SectionLink } from '@/components/market-ui';
import { getPublicMarket } from '@/lib/market/queries';
import { getWallOperationalAlert } from '@/lib/alerts';
import { getNews } from '@/lib/news/queries';
import { NewsCards } from '@/components/news-cards';
import { MarketHeatmap } from '@/components/market-heatmap';
import { requireUser } from '@/lib/auth/session';
import { detectMissedRuns } from '@/lib/market/missed-run';
import { getSignals } from '@/lib/signals/queries';
import { TopIdeas } from '@/components/signal-research';
const indicators = ['NGX ASI', 'NGX 30', 'USD / NGN', 'T-bill', 'Inflation', 'Brent'];
export default async function Wall() {
  const user = await requireUser();
  if (user.role === 'owner') await detectMissedRuns();
  const [market, alert, news, research] = await Promise.all([getPublicMarket(), getWallOperationalAlert(), getNews({limit:5}), getSignals()]);
  return <><PageHeading eyebrow="YOUR MARKET, CLEARER" title="The Wall" description="Your market at a glance."/>
    {(alert.active !== false || market.latestImportFailed || !market.enabled) && <div className="status-banner" role="status">{user.role === 'owner' ? <>{!market.enabled ? 'Market data is temporarily unavailable.' : market.latestImportFailed ? 'The latest price import failed. Showing the last available data.' : alert.active === null ? 'Operational status is temporarily unavailable.' : alert.detail ?? 'An operational event needs attention.'} <SectionLink href="/alerts">View alerts</SectionLink></> : 'An operational event needs attention.'}</div>}
    <div className="market-strip" aria-label="Market indicators">{indicators.map(name => <div className="market-cell" key={name}><span>{name}</span><strong>—</strong></div>)}</div>
    <p className="source-note">Index and macro indicators appear once their verified sources are connected. Imported stock prices are shown below.</p>
    {!market.prices.length && <p className="price-unavailable">Price unavailable. Last known date unavailable.</p>}
    <div className="wall-grid"><div className="stack"><Card title="The brief" kicker="What matters to the market today"><Empty what="A brief of market developments" source="forecast analysis is"/><SectionLink href="/forecast">View forecast</SectionLink></Card>
    <Card title="Sector heatmap" kicker="The market by sector"><MarketHeatmap prices={market.prices}/><SectionLink href="/screener">Explore screener</SectionLink></Card></div>
    <div className="stack"><Card title="Top ideas" kicker="Research informed by market data"><TopIdeas signals={research.signals} unavailable={research.unavailable}/><SectionLink href="/screener">Explore screener</SectionLink></Card><Card title="Latest news" kicker="Developments worth following"><>{news.unavailable ? <p>News is temporarily unavailable.</p> : news.stories.length ? <NewsCards stories={news.stories}/> : <Empty what="Recent market stories" source="news sources are"/>}</><SectionLink href="/news">View all news</SectionLink></Card><Card title="AI paper account" kicker="Simulation, dummy money"><Empty what="The shared AI account and its performance" source="the paper trading engine is"/><SectionLink href="/paper">View AI account</SectionLink></Card></div></div>
  </>;
}
