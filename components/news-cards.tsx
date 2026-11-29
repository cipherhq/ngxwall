import Link from 'next/link';
import type { NewsStory } from '@/lib/news/queries';
function sentimentLabel(value:number){
 if(!Number.isFinite(value))return 'unavailable';
 const label=value>0.1?'positive':value< -0.1?'negative':'neutral';
 return `${label} (${value>0?'+':''}${value.toFixed(2)})`;
}
export function NewsCards({ stories, compact=false }: { stories: NewsStory[]; compact?:boolean }) {
 return <div className={'news-list'+(compact?' compact-news':'')}>{stories.map(story=>{
  const tag=story.tag;
  return <article className="news-story" key={story.id}>
   <div className="news-meta"><span>{[...new Set(story.sources.map(source=>source.type))].join(' · ')}</span><time dateTime={story.publishedAt}>{new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'Africa/Lagos'}).format(new Date(story.publishedAt))} WAT</time></div>
   <h3>{story.headline}</h3>
   <div className="news-analysis-tags" aria-label="News analysis tags">
    <span className="news-tag-chip">{tag?`Impact ${tag.impact}/5`:'Impact pending'}</span>
    <span className="news-tag-chip">Sentiment: {tag?sentimentLabel(tag.sentiment):'pending'}</span>
    {tag?(tag.sectors?.length?tag.sectors.map(sector=><span key={sector} className="news-tag-chip">Sector: {sector}</span>):<span className="news-tag-chip">No affected sectors</span>):<span className="news-tag-chip">Sectors pending</span>}
    {tag?(tag.tickers.length?tag.tickers.map(ticker=><Link className="news-tag-chip" key={ticker.symbol} href={`/stock?symbol=${encodeURIComponent(ticker.symbol)}`}>{ticker.symbol} {ticker.direction==='up'?'↑':ticker.direction==='down'?'↓':'↔'} {ticker.direction}</Link>):<span className="news-tag-chip">No linked tickers</span>):<span className="news-tag-chip">Tickers pending</span>}
    <span className="news-tag-chip">Event type: {tag?(tag.eventType??'other'):'pending'}</span>
   </div>
   {!compact&&(tag?<p>{tag.summary}</p>:<p className="analysis-pending">Analysis pending.</p>)}
   <p><strong>Why it matters:</strong> {tag?tag.why:'Analysis is pending. Context appears after validation.'}</p>
   {tag&&!compact&&<p className="source-note">AI analysis of the headline and available bounded RSS context; may be wrong. Full articles are not reviewed.</p>}
   <div className="news-footer"><div className="news-sources"><span>{story.sourceCount} {story.sourceCount===1?'source':'sources'}:</span>{story.sources.map(source=><a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">{source.name}<span className="sr-only"> (opens in a new tab)</span></a>)}</div>{compact&&tag&&<details className="news-summary"><summary>Summary</summary><p>{tag.summary}</p><p className="source-note">AI analysis of the headline and available bounded RSS context; may be wrong. Full articles are not reviewed.</p></details>}</div>
  </article>;
 })}</div>;
}
