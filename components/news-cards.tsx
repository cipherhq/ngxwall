import Link from 'next/link';
import type { NewsStory } from '@/lib/news/queries';

export function NewsCards({ stories }: { stories: NewsStory[] }) {
  return <div className="news-list">{stories.map(story => <article className="news-story" key={story.id}>
    <div className="news-meta"><span>{[...new Set(story.sources.map(source => source.type))].join(' · ')}</span><time dateTime={story.publishedAt}>{new Intl.DateTimeFormat('en-US', { month:'short', day:'numeric', hour:'numeric', minute:'2-digit', timeZone:'Africa/Lagos' }).format(new Date(story.publishedAt))} WAT</time>{story.tag && <span>Impact {story.tag.impact}/5</span>}</div>
    <h3>{story.headline}</h3>
    {story.tag ? <><p>{story.tag.summary}</p><p><strong>Why it matters:</strong> {story.tag.why}</p><div className="news-tickers">{story.tag.tickers.map(ticker => <Link key={ticker.symbol} href={`/stock?symbol=${encodeURIComponent(ticker.symbol)}`}>{ticker.symbol} · {ticker.direction}</Link>)}</div><p className="source-note">AI analysis of headline evidence; may be wrong.</p></> : <p className="analysis-pending">Analysis pending.</p>}
    <div className="news-sources"><span>{story.sourceCount} {story.sourceCount===1?'source':'sources'}:</span>{story.sources.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">{source.name}<span className="sr-only"> (opens in a new tab)</span></a>)}</div>
  </article>)}</div>;
}
