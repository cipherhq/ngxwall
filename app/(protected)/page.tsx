import {RaceDashboard} from '@/components/performance';
import {getRaceState} from '@/lib/race/queries';
import { Card, Empty, PageHeading, SectionLink } from '@/components/market-ui';
import { getPublicMarket } from '@/lib/market/queries';
import { getWallOperationalAlert } from '@/lib/alerts';
import { getNews } from '@/lib/news/queries';
import { NewsCards } from '@/components/news-cards';
import { MarketHeatmap } from '@/components/market-heatmap';
import { requireUser } from '@/lib/auth/session';
import { detectMissedRuns } from '@/lib/market/missed-run';
import { getSignals } from '@/lib/signals/queries';
import {WallIdeas} from '@/components/wall-research';
import {GoalSummary,WaitingPaper} from '@/components/private-tracking';
import {getGoalState} from '@/lib/portfolio/queries';
import {getForecastState} from '@/lib/reports/queries';
import {getPaperState} from '@/lib/paper/queries';
import {watTime} from '@/components/forecast-report';
const indicators = ['NGX ASI', 'NGX 30', 'USD / NGN', 'T-bill', 'Inflation', 'Brent'];
export default async function Wall() {
  const user = await requireUser();
  if (user.role === 'owner') await detectMissedRuns();
  const [market, alert, news, research, forecast, paper, race, goal, mine] = await Promise.all([getPublicMarket(), getWallOperationalAlert(), getNews({limit:5}), getSignals(), getForecastState(), getPaperState('shared'), getRaceState('shared'),getGoalState(),getPaperState('mine')]);
  return <><PageHeading eyebrow="YOUR MARKET, CLEARER" title="The Wall" description="Your market at a glance."><form action="/screener" method="get" className="stock-search"><label htmlFor="wall-stock-search">Search stocks</label><input id="wall-stock-search" name="q" maxLength={100} placeholder="Ticker or company"/><button>Search</button></form></PageHeading>
    {(alert.active !== false || market.latestImportFailed || !market.enabled) && <div className="status-banner" role="status">{user.role === 'owner' ? <>{!market.enabled ? 'Market data is temporarily unavailable.' : market.latestImportFailed ? 'The latest price import failed. Showing the last available data.' : alert.active === null ? 'Operational status is temporarily unavailable.' : alert.detail ?? 'An operational event needs attention.'} <SectionLink href="/alerts">View alerts</SectionLink></> : 'An operational event needs attention.'}</div>}
    <div className="market-strip" tabIndex={0} role="region" aria-label="Market indicators">{indicators.map(name => <div className="market-cell" key={name}><span>{name}</span><strong>—</strong><small className="table-meta">Source not connected</small></div>)}</div>
    <p className="source-note">Index and macro feeds are not connected: NGX ASI, NGX 30, USD / NGN, T-bill yield, inflation and Brent remain unavailable. The stock-price import does not supply these indicators. Imported stock prices are shown below.</p>
    {!market.prices.length && <p className="price-unavailable">Price unavailable. Last known date unavailable.</p>}
    <div className="wall-dashboard"><div className="wall-goal"><GoalSummary state={goal} compact/></div><div className="wall-brief"><Card title="The brief" kicker="Stored research, linked to evidence">{forecast.latest?<><p className="filter-hint">{forecast.latest.content.headline.text}</p><p className="source-note">Stored report · {watTime(forecast.latest.createdAt)} · {forecast.latest.sourceCount} cited items</p></>:<p className="filter-hint">{forecast.unavailable?'Forecast reports are temporarily unavailable.':'No stored forecast yet. Material cited evidence is required.'}</p>}<SectionLink href="/forecast">View forecast</SectionLink></Card></div>
    <div className="wall-heatmap"><Card title="Sector heatmap" kicker="Stocks grouped by recorded sector · End-of-day change"><MarketHeatmap prices={market.prices} previewLimit={12}/><SectionLink href="/screener">Explore screener</SectionLink></Card></div><div className="wall-pending"><WaitingPaper state={mine}/></div>
    <div className="wall-ideas"><Card title="Top ideas" kicker="Research informed by market data"><WallIdeas signals={research.signals} unavailable={research.unavailable}/><SectionLink href="/screener">Explore screener</SectionLink></Card></div><div className="wall-news"><Card title="Latest news" kicker="Developments worth following">{news.unavailable?<p>News is temporarily unavailable.</p>:news.stories.length?<NewsCards stories={news.stories}/>:<Empty what="Recent market stories" source="news sources are"/>}<SectionLink href="/news">View all news</SectionLink></Card></div>
    <div className="wall-ai"><Card title="AI paper account" kicker="Simulation, dummy money"><p className="filter-hint">{paper.unavailable?'Shared paper account is temporarily unavailable.':paper.account?'Shared autonomous account active. View its verified balances, positions and immutable activity.':'The shared account has not been started. No simulated performance is available.'}</p><SectionLink href="/paper">View AI account</SectionLink></Card><RaceDashboard state={race} compact/></div></div>
  </>;
}
