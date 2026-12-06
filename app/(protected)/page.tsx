import {refreshReadFailed} from '@/lib/refresh/read-state';
import {RefreshToolbar,RefreshForm} from '@/components/auto-refresh';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RaceDashboard} from '@/components/performance';
import {getRaceState} from '@/lib/race/queries';
import { Card, Empty, SectionLink } from '@/components/market-ui';
import { getPublicMarket } from '@/lib/market/queries';
import {getWallHeatmap}from'@/lib/market/heatmap';
import { getWallOperationalAlert } from '@/lib/alerts';
import { getNews } from '@/lib/news/queries';
import { NewsCards } from '@/components/news-cards';
import { SectorTreemap } from '@/components/market-heatmap';
import { requireUser } from '@/lib/auth/session';
import {getMarketStrip} from '@/lib/market-strip/queries';
import {MarketStrip} from '@/components/market-strip';
import { getSignals } from '@/lib/signals/queries';
import {WallIdeas} from '@/components/wall-research';
import {GoalSummary,WaitingPaper} from '@/components/private-tracking';
import {getGoalState} from '@/lib/portfolio/queries';
import {getForecastState} from '@/lib/reports/queries';
import {getPaperState} from '@/lib/paper/queries';
import {watTime} from '@/components/forecast-report';
import {ownerFacts,ownerEvents,ownerQuotes} from '@/lib/market/provider';
import {newerQuotes} from '@/lib/market/provider-quotes.mjs';

async function Wall() {
  const user = await requireUser();
  const asOf = new Date();
  const [market, alert, news, research, forecast, paper, race, goal, mine, strip, heatmap, quotes, events] = await Promise.all([getPublicMarket(asOf), getWallOperationalAlert(), getNews({limit:5}), getSignals(asOf), getForecastState(), getPaperState('shared'), getRaceState('shared'),getGoalState(),getPaperState('mine'),getMarketStrip(),getWallHeatmap(asOf), user.role==='owner'?ownerQuotes():[],user.role==='owner'?ownerEvents():[]]);
  const symbols = new Set(market.prices.map(p=>p.symbol));
  const leaders = research.signals.filter(s=>s.score!==null && s.levels!==null && !s.stale && symbols.has(s.symbol))
    .sort((a,b)=>b.score!-a.score! || a.symbol.localeCompare(b.symbol)).slice(0,5);
  const facts = user.role==='owner' && market.enabled && !research.unavailable && leaders.length
    ? await ownerFacts(leaders.map(s=>s.symbol)) : [];
  const amount = (v:number|null)=>v===null?'Unavailable':v.toLocaleString('en-US',{maximumFractionDigits:4});
  const recent = market.enabled ? events.filter(e=>symbols.has(e.symbol)).slice(0,6) : [];
  const updates: {symbol:string;price:number;date:string}[] = market.enabled ? newerQuotes(quotes,market.prices) : [];
  refreshReadFailed(!market.enabled || market.signalsUnavailable===true || alert.active===null || news.unavailable || research.unavailable || forecast.unavailable || paper.unavailable || race.unavailable || goal.unavailable || mine.unavailable || heatmap.backendError);
  return <><h1 className="sr-only">The Wall</h1><div className="wall-topbar"><MarketStrip cells={strip}/><RefreshForm action="/screener" method="get" className="stock-search"><label className="sr-only" htmlFor="wall-stock-search">Search stocks</label><input id="wall-stock-search" name="q" maxLength={100} placeholder="Search ticker or company"/><button aria-label="Search stocks">⌕</button></RefreshForm></div>
    <div className={`wall-status-row${alert.active !== false || market.latestImportFailed || !market.enabled?" has-alert":""}`}>{(alert.active !== false || market.latestImportFailed || !market.enabled) && <div className="status-banner" role="status">{user.role === 'owner' ? <>{!market.enabled ? 'Market data is temporarily unavailable.' : market.latestImportFailed ? 'The latest price import failed. Showing the last available data.' : alert.active === null ? 'Operational status is temporarily unavailable.' : alert.detail ?? 'An operational event needs attention.'} <SectionLink href="/alerts">View alerts</SectionLink></> : 'An operational event needs attention.'}</div>}<RefreshToolbar variant="wall"/></div>

    {updates.length > 0 && <details className="status-banner">
      <summary>NGN Market · {updates.length} newer quotes · Latest update {updates[0].date} WAT</summary>
      <p>Update dates are not verified closing dates. Research and paper trades still use official NGX closes.</p>
      <div style={{maxHeight:'18rem',overflow:'auto'}}>
        <table><thead><tr><th>Stock</th><th>Quote (₦)</th><th>Updated (WAT)</th></tr></thead>
          <tbody>{updates.map(q=><tr key={q.symbol}><td>{q.symbol}</td><td>{q.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4})}</td><td>{q.date}</td></tr>)}</tbody>
        </table>
      </div>
    </details>}
    {facts.length>0 && <details className="status-banner">
      <summary>Top ideas · Financial results from Investo — investo.ng</summary>
      <p>Historical figures for the period shown. P/E is reported by Investo and may differ from today’s valuation. These figures do not change scores or order sizes.</p>
      <ul>{facts.map(({symbol,facts:f})=><li key={symbol}><strong>{symbol}</strong> {f?
        <>{f.period} · {f.source} · {f.kind} {f.date} · EPS (₦) {amount(f.eps)} · Book value/share (₦) {amount(f.book)} · P/E {amount(f.pe)}</>
        :'No dated figures available'}</li>)}</ul>
    </details>}
    {recent.length > 0 && <details className="status-banner">
      <summary>Market events · Investo — investo.ng · Latest detection {new Date(recent[0].time).toLocaleDateString('en-US',{timeZone:'Africa/Lagos',dateStyle:'medium'})}</summary>
      <p>Historical events from the past 30 days. Detection times in Lagos. These observations do not change scores or trigger trades.</p>
      <ul>{recent.map((e,i)=><li key={i}><a href={e.url} target="_blank" rel="noopener noreferrer">{e.symbol} · {e.label}</a> · {new Date(e.time).toLocaleString('en-US',{timeZone:'Africa/Lagos',dateStyle:'medium',timeStyle:'short'})}</li>)}</ul>
    </details>}
    {!market.prices.length && <p className="price-unavailable">Price unavailable. Last known date unavailable.</p>}
    <div className="wall-dashboard"><div className="wall-goal"><GoalSummary state={goal} compact/></div><div className="wall-brief"><Card title="The brief" kicker="Stored research, linked to evidence">{forecast.latest?<><p className="brief-headline">{forecast.latest.content.headline.text}</p><p className="source-note">Stored report · {watTime(forecast.latest.createdAt)} · {forecast.latest.sourceCount} cited items</p></>:<p className="filter-hint">{forecast.unavailable?'Forecast reports are temporarily unavailable.':'No stored forecast yet. Material cited evidence is required.'}</p>}<SectionLink href="/forecast">View forecast</SectionLink></Card></div>
    <div className="wall-heatmap"><Card title="Sector heatmap" kicker="Stocks grouped by recorded sector · End-of-day change"><SectorTreemap state={heatmap}/><SectionLink href="/screener">Explore screener</SectionLink></Card></div><div className="wall-pending"><WaitingPaper state={mine}/></div>
    <div className="wall-ideas"><Card title="Top ideas" kicker="Research informed by market data"><WallIdeas signals={research.signals} unavailable={research.unavailable}/><SectionLink href="/screener">Explore screener</SectionLink></Card></div><div className="wall-news"><Card title="Latest news" kicker={`Latest ${Math.min(2,news.stories.length)} stories · View all news for the complete feed.`}>{news.unavailable?<p>News is temporarily unavailable.</p>:news.stories.length?<><NewsCards stories={news.stories.slice(0,2)} compact/></>:<Empty what="Recent market stories" source="news sources are"/>}<SectionLink href="/news">View all news</SectionLink></Card></div>
    <div className="wall-ai"><Card title="AI paper account" kicker="Simulation, dummy money"><p className="filter-hint">{paper.unavailable?'Shared paper account is temporarily unavailable.':paper.account?'Shared autonomous account active. View its verified balances, positions and immutable activity.':'The shared account has not been started. No simulated performance is available.'}</p><SectionLink href="/paper">View AI account</SectionLink></Card><RaceDashboard state={race} compact/></div></div>
  </>;
}

export default withRefreshReceipt(Wall,'/');
