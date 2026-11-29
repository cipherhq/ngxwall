import { Card, Empty, PageHeading } from '@/components/market-ui';
import { getNews } from '@/lib/news/queries';
import { NewsCards } from '@/components/news-cards';
import { getPublicStock, getPublicStockHistory } from '@/lib/market/queries';

function PriceChart({points}:{points:Array<{tradeDate:string;price:number}>}) {
  if (points.length < 2) return <Empty what="Price history and news pins" source="historical NGX prices and news are"/>;
  const values=points.map(p=>p.price), min=Math.min(...values), max=Math.max(...values), span=max-min || 1;
  const path=points.map((p,i)=>`${i===0?'M':'L'} ${(i/(points.length-1)*100).toFixed(2)} ${(90-(p.price-min)/span*80).toFixed(2)}`).join(' ');
  return <div className="chart-wrap"><svg viewBox="0 0 100 100" role="img" aria-label={`End-of-day closing price history from ${points[0].tradeDate} to ${points[points.length-1].tradeDate}`} preserveAspectRatio="none"><path d={path} fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke"/></svg><div><span>{points[0].tradeDate}</span><span>{points[points.length-1].tradeDate}</span></div></div>;
}
export default async function Stock({searchParams}:{searchParams:Promise<{symbol?:string}>}) {
  const {symbol} = await searchParams;
  const [stock,history,news] = typeof symbol === 'string' ? await Promise.all([getPublicStock(symbol),getPublicStockHistory(symbol),getNews({symbol,limit:10})]) : [null,[],{stories:[],unavailable:false}];
  return <><PageHeading eyebrow="STOCK RESEARCH" title={stock?.name ?? 'Stock'} description="Price, context and a plan in one place."/>
    <div className="two-column"><div className="stack"><Card title="Price chart" kicker="Price history and news pins">{stock ? <><p className="source-note">Source: NGX, end of day · {stock.asOfLabel} {stock.stale && <span className="stale-badge">Stale</span>}</p><p className="large-value">₦{stock.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</p><PriceChart points={history}/></> : <p className="price-unavailable">Price unavailable. Last known date unavailable.</p>}</Card><Card title="Latest news" kicker="The stories behind the move"><>{news.unavailable ? <p>News is temporarily unavailable.</p> : news.stories.length ? <NewsCards stories={news.stories}/> : <p>No validated ticker-matched news yet. Stories appear after analysis identifies this stock.</p>}</></Card></div><div className="stack"><Card title="AI paper account levels"><p className="filter-hint">Trade levels appear once ngxwall’s analysis covers this stock.</p></Card><Card title="The plan"><Empty what="A research plan and its reasoning" source="signals and rules are"/></Card><Card title="Risks"><Empty what="Risks and what would change the thesis" source="signals and news sources are"/></Card></div></div></>;
}
