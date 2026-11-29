import Link from 'next/link';
import type { StockSignal } from '@/lib/signals/queries';

export function SignalSummary({signal}:{signal:StockSignal}) {
 return <div className="signal-summary"><div><span className="muted-label">Signal score</span><p className="large-value">{signal.score===null?'Insufficient data':`${signal.score}/100`}</p></div><p className="source-note">Policy {signal.policyVersion} · {signal.coverage}% input coverage · Evaluated {new Date(signal.asOf).toLocaleString('en-US',{timeZone:'Africa/Lagos'})} WAT</p>{signal.score===null&&<p className="filter-hint">Missing inputs are never replaced by estimates or redistributed weights.</p>}</div>;
}
export function ScoreBreakdown({signal}:{signal:StockSignal}) {
 return <><dl className="score-components">{signal.components.map(c=><div key={c.name}><dt>{c.name}</dt><dd>{c.value===null?'Unavailable':c.value.toFixed(2)} / {c.max}</dd><progress max={c.max} value={c.value??0} aria-label={`${c.name}: ${c.value===null?'unavailable':`${c.value.toFixed(2)} of ${c.max}`}`}/></div>)}</dl><details className="score-inputs"><summary>Score inputs and policy</summary><SignalSummary signal={signal}/><ul className="research-reasons">{signal.components.map(c=><li key={c.name}><strong>{c.name}:</strong> {c.reason}</li>)}</ul></details>{signal.fundamental&&<p className="filter-hint">Fundamentals: P/E {signal.fundamental.pe} · dividend yield {signal.fundamental.dividendYield}% · as of {signal.fundamental.asOf}. <a href={signal.fundamental.sourceUrl} target="_blank" rel="noopener noreferrer">Owner-sourced reference</a>. Recorded {new Date(signal.fundamental.recordedAt).toLocaleString('en-US',{timeZone:'Africa/Lagos'})} WAT.</p>}</>;
}
export function SignalLevels({signal}:{signal:StockSignal}) {
 const levels=signal.levels;
 if(!levels)return <><p className="filter-hint">Trade levels appear once ngxwall’s analysis covers this stock.</p><ul className="research-reasons">{signal.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul></>;
 const money=(n:number)=>`₦${n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4})}`;
 return <><p className="source-note">Reference research levels · Close, {signal.tradeDate} · House rules revision {levels.rulesRevision}</p><dl className="research-facts"><div><dt>Reference entry</dt><dd>{money(levels.entry)}</dd></div><div><dt>Stop</dt><dd>{money(levels.stop)}</dd></div><div><dt>Take profit · first third</dt><dd>{money(levels.target1)}</dd></div><div><dt>Take profit · second third</dt><dd>{money(levels.target2)}</dd></div></dl><p className="filter-hint">Simulation, dummy money. These are reference levels, not a fill or guaranteed outcome. Personal sizing uses your own Rules.</p></>;
}
export function RulesChecklist({signal}:{signal:StockSignal}) {
 return <ul className="rules-checklist">{signal.checklist.map(item=><li key={item.label}><span className="check-state">{item.status==='pass'?'Pass':item.status==='fail'?'Not met':'Unknown'}</span><div><strong>{item.label}</strong><p>{item.detail}</p></div></li>)}</ul>;
}
export function SignalEvidence({signal}:{signal:StockSignal}) {
 const groups=[{name:'Evidence for',rows:signal.evidence.filter(e=>e.eligible&&e.direction==='up')},{name:'Evidence against',rows:signal.evidence.filter(e=>e.eligible&&e.direction==='down')},{name:'Neutral evidence',rows:signal.evidence.filter(e=>e.eligible&&e.direction==='neutral')},{name:'Excluded or awaiting corroboration',rows:signal.evidence.filter(e=>!e.eligible)}];
 return <div className="stack">{groups.map(group=><section key={group.name} className="evidence-group"><h3>{group.name}</h3>{group.rows.length?<ul>{group.rows.map(e=><li key={e.articleId}>{e.url?<a href={e.url} target="_blank" rel="noopener noreferrer">{e.headline}</a>:<span>{e.headline}</span>}<p className="source-note">{e.publisher} · Published {new Date(e.publishedAt).toLocaleString('en-US',{timeZone:'Africa/Lagos'})} WAT · Tagged {new Date(e.taggedAt).toLocaleString('en-US',{timeZone:'Africa/Lagos'})} WAT</p><p>{e.reason}</p></li>)}</ul>:<p className="filter-hint">No qualifying evidence in this group.</p>}</section>)}</div>;
}
export function TopIdeas({signals,unavailable}:{signals:StockSignal[];unavailable:boolean}) {
 const eligible=signals.filter(s=>s.score!==null&&s.levels!==null).sort((a,b)=>b.score!-a.score!||a.symbol.localeCompare(b.symbol)).slice(0,5);
 return unavailable?<p>Signals are temporarily unavailable.</p>:eligible.length?<ul className="top-ideas">{eligible.map(s=><li key={s.symbol}><span className="signal-number">{s.score}</span><div><Link href={`/stock?symbol=${encodeURIComponent(s.symbol)}`}>{s.symbol}</Link><p>{s.name}</p><Link className="text-link" href={`/why?symbol=${encodeURIComponent(s.symbol)}`}>View evidence</Link></div></li>)}</ul>:<p className="filter-hint">No stocks meet all signal and house-rule checks yet. Scores need fresh prices, complete history, sourced fundamentals and corroborated news.</p>;
}
