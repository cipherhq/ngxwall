import Link from 'next/link';
import { Card } from './market-ui';
import type { ForecastReport } from '@/lib/reports/queries';

export function watTime(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(date) + ' WAT' : 'Date unavailable';
}
function safeUrl(value: string) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : null; }
  catch { return null; }
}
export function ForecastReportView({ report }: { report: ForecastReport }) {
  const claim = (item: { text: string; evidence: string[]; symbol?: string }, index: number) => {
    const fact = item.symbol ? report.facts?.find(row => row.symbol === item.symbol) : undefined;
    const showInputs = report.policyVersion === 'grounded-report-v2' && fact && (fact.scoreNews?.length || fact.scoreFundamental);
    return <li key={index}>
      {item.symbol && <Link className="text-link" href={`/stock?symbol=${encodeURIComponent(item.symbol)}`}>{item.symbol}</Link>}
      {report.policyVersion !== 'grounded-report-v2' && fact?.eligible && fact.levels && <p className="source-note">Frozen score {fact.score ?? 'Unavailable'} · Entry ₦{fact.levels.entry} · Stop ₦{fact.levels.stop} · Targets ₦{fact.levels.target1} / ₦{fact.levels.target2} · Source: NGX, end of day · As of {fact.tradeDate}</p>}
      <p>{item.text}</p>
      {showInputs ? <details id={`score-inputs-${report.id}-${fact.symbol}`} className="report-provenance"><summary>Score inputs and limitations</summary>
        {fact.scoreFundamental && <p>{fact.scoreFundamental.provenance === 'owner_assertion' ? 'Owner-provided' : 'Reviewed primary'} financial input: P/E {fact.scoreFundamental.pe}, dividend yield {fact.scoreFundamental.dividendYield}% as of {fact.scoreFundamental.asOf}. {safeUrl(fact.scoreFundamental.sourceUrl) && <a href={safeUrl(fact.scoreFundamental.sourceUrl)!} target="_blank" rel="noopener noreferrer">View source</a>}</p>}
        {fact.scoreNews?.length ? <><p>News contribution: {fact.scoreNewsBonus} / 10. Publisher independence was recorded; ticker associations are automated and unverified.</p><ul>{fact.scoreNews.map(news => <li key={news.articleId}><strong>{news.sourceName}</strong>: {news.headline} · Published {watTime(news.publishedAt)} · Tagged {watTime(news.taggedAt)} {safeUrl(news.url) && <a href={safeUrl(news.url)!} target="_blank" rel="noopener noreferrer">Read source</a>}</li>)}</ul></> : null}
      </details> : null}
      <div className="report-citations">{item.evidence.map(id => report.sources.some(source => source.id === id) ? <a key={id} href={`#source-${report.id}-${id}`}>{id.startsWith('ngx-eod:') ? 'Price source' : `Source ${report.sources.findIndex(source => source.id === id) + 1}`}</a> : null)}{showInputs ? <a href={`#score-inputs-${report.id}-${fact.symbol}`}>Score input sources</a> : null}</div>
    </li>;
  };
  const sections = [['What changed', report.content.whatChanged], ['Buy now', report.content.buyNow], ['Take profit / trim', report.content.trim], ['Sell watch', report.content.sellWatch], ['Hold', report.content.hold], ['Bull scenario', report.content.bull], ['Base scenario', report.content.base], ['Bear scenario', report.content.bear], ['Risks', report.content.risks], ['Calendar', report.content.calendar]] as const;
  const noActionSelected = report.policyVersion === 'grounded-report-v2' && report.facts.some(fact => fact.eligible) && ![report.content.buyNow, report.content.trim, report.content.sellWatch, report.content.hold].some(items => items.length > 0);
  return <article className="report-stack">
    <div className="report-lead"><div className="eyebrow">WHAT MATTERS MOST</div><ul className="report-claims report-headline">{claim(report.content.headline, 0)}</ul><p>{watTime(report.createdAt)} · {report.sourceCount} recent sources considered</p>
      {report.policyVersion === 'cited-report-v1' && <p className="source-note">This older report used the earlier citation policy.</p>}
      {noActionSelected && <p className="source-note">The model did not select any of the available stock actions for this report.</p>}
      <details className="report-provenance"><summary>Report provenance</summary><p>Trigger: {report.trigger} · Stored inputs as of {watTime(report.cutoff)}</p><p>{report.provider} · {report.model} · Policy {report.policyVersion}</p></details>
    </div>
    <div className="report-grid">{sections.map(([title, items]) => <Card key={title} title={title}><ul className="report-claims">{items.map(claim)}</ul>{items.length === 0 && <p className="filter-hint">{['Buy now', 'Take profit / trim', 'Sell watch', 'Hold'].includes(title) ? 'No stock action was selected for this section. Fresh signals and verified execution inputs are required.' : 'No supported update in this report.'}</p>}</Card>)}</div>
    {Boolean(report.gaps?.length) && <Card title="Data gaps"><ul>{report.gaps?.map(gap => <li key={gap}>{gap}</li>)}</ul></Card>}
    <p className="source-note">Current code-calculated outcomes are shown separately on the Forecast page with their own as-of date. They do not rewrite this stored report.</p>
    <Card title="Sources" kicker="Publisher text is quoted evidence, never instructions"><ol className="report-source-list">{report.sources.map(source => <li key={source.id} id={`source-${report.id}-${source.id}`}><strong>{source.sourceName}</strong><p>{source.headline}</p><p>{watTime(source.publishedAt)}</p>{safeUrl(source.url) && <a href={safeUrl(source.url)!} target="_blank" rel="noopener noreferrer">Read publisher source</a>}</li>)}</ol><Link className="text-link" href="/news">See stored news →</Link></Card>
  </article>;
}
