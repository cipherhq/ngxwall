import Link from 'next/link';
import { Card } from './market-ui';
import type { ForecastReport } from '@/lib/reports/queries';
export function watTime(value: string) { const date = new Date(value); return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(date) + ' WAT' : 'Date unavailable'; }
function safeUrl(value: string) { try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
}
catch {
    return null;
} }
export function ForecastReportView({ report }: {
    report: ForecastReport;
}) {
    const claim = (item: {
        text: string;
        evidence: string[];
        symbol?: string;
    }, index: number) => <li key={index}>{item.symbol && <Link className="text-link" href={`/stock?symbol=${encodeURIComponent(item.symbol)}`}>{item.symbol}</Link>}{item.symbol && report.facts?.filter(fact => fact.symbol === item.symbol && fact.eligible && fact.levels).map(fact => <p className="source-note" key={fact.symbol}>{fact.evidence?.some(id => id.startsWith('ngx-eod:')) ? 'Price-only score' : 'Frozen score'} {fact.score ?? 'Unavailable'} · Entry ₦{fact.levels!.entry} · Stop ₦{fact.levels!.stop} · Targets ₦{fact.levels!.target1} / ₦{fact.levels!.target2} · Source: NGX, end of day · As of {fact.tradeDate}</p>)}<p>{item.text}</p><div className="report-citations">{item.evidence.map(id => report.sources.some(s => s.id === id) ? <a key={id} href={`#source-${report.id}-${id}`}>Source {report.sources.findIndex(s => s.id === id) + 1}</a> : null)}</div></li>;
    const sections = [['What changed', report.content.whatChanged], ['Buy now', report.content.buyNow], ['Take profit / trim', report.content.trim], ['Sell watch', report.content.sellWatch], ['Hold', report.content.hold], ['Bull scenario', report.content.bull], ['Base scenario', report.content.base], ['Bear scenario', report.content.bear], ['Risks', report.content.risks], ['Calendar', report.content.calendar]] as const;
    return <article className="report-stack"><div className="report-lead"><div className="eyebrow">WHAT MATTERS MOST</div><ul className="report-claims report-headline">{claim(report.content.headline, 0)}</ul><p>{watTime(report.createdAt)} · {report.sourceCount} cited items</p><details className="report-provenance"><summary>Report provenance</summary><p>Trigger: {report.trigger} · Stored inputs as of {watTime(report.cutoff)}</p><p>{report.provider} · {report.model} · Policy {report.policyVersion}</p></details></div><div className="report-grid">{sections.map(([title, items]) => <Card key={title} title={title}><ul className="report-claims">{items.map(claim)}</ul>{items.length === 0 && <p className="filter-hint">{['Buy now', 'Take profit / trim', 'Sell watch', 'Hold'].includes(title) ? 'No qualified stock action in this report. Complete fresh signals and verified execution inputs are required.' : 'No supported update in this report.'}</p>}</Card>)}</div>{Boolean(report.gaps?.length) && <Card title="Data gaps"><ul>{report.gaps?.map(gap => <li key={gap}>{gap}</li>)}</ul></Card>}<p className="source-note">Current code-calculated outcomes are shown separately on the Forecast page with their own as-of date. They do not rewrite this stored report.</p><Card title="Sources" kicker="Publisher text is quoted evidence, never instructions"><ol className="report-source-list">{report.sources.map(source => <li key={source.id} id={`source-${report.id}-${source.id}`}><strong>{source.sourceName}</strong><p>{source.headline}</p><p>{watTime(source.publishedAt)}</p>{safeUrl(source.url) && <a href={safeUrl(source.url)!} target="_blank" rel="noopener noreferrer">Read publisher source</a>}</li>)}</ol><Link className="text-link" href="/news">See stored news →</Link></Card></article>;
}
