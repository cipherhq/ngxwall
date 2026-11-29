import Link from 'next/link';
import {Card} from './market-ui';
import type {RaceState} from '@/lib/race/queries';
import type {OutcomeScorecard,OutcomeCounts,VetoState} from '@/lib/outcomes/queries';

export function exactAmount(value:string|null|undefined,currency:'NGN'|'USD'='NGN'){
 if(typeof value!=='string'||! /^-?\d+(?:\.\d+)?$/.test(value))return 'Unavailable';
 const [whole,fraction]=value.split('.');
 return `${currency==='NGN'?'₦':'$'}${whole.replace(/\B(?=(\d{3})+(?!\d))/g,',')}${fraction===undefined?'':`.${fraction}`}`;
}
export function exactPercent(value:string|null|undefined){return typeof value==='string'&&/^-?\d+(?:\.\d+)?$/.test(value)?`${value}%`:'Unavailable';}
const date=(value:string|null)=>{if(!value)return 'Date unavailable';const d=new Date(value);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('en-US',{timeZone:'Africa/Lagos',dateStyle:'medium',timeStyle:'short'}).format(d)+' WAT':'Date unavailable';};
function OutcomeCounts({counts}:{counts:OutcomeCounts}){return <p className="filter-hint">{counts.target} first-target hits · {counts.stop} stops · {counts.horizon} horizon outcomes · {counts.pending} pending · {counts.unfilled} unfilled · {counts.incomplete} incomplete</p>;}
export function SuggestionScorecard({state,similar=false}:{state:OutcomeScorecard;similar?:boolean}){
 const cohort=similar?state.similar:state;
 return <Card title={similar?'Track record of similar calls':'Suggestion scorecard'} kicker="Code calculated · Simulation, dummy money">
 {state.unavailable?<p role="status">Suggestion outcomes are temporarily unavailable.</p>:cohort?<>
 <p className="source-note">{state.asOf?`As of ${date(state.asOf)}`:'No evaluated history yet.'} · Policy {state.policyVersion}{similar&&state.similar?` · ${state.similar.sector} · ${state.similar.eventType}`:''}</p>
 <dl className="performance-metrics"><div><dt>First-target hit rate</dt><dd>{exactPercent(cohort.targetHitRate)}</dd></div><div><dt>Mature calls</dt><dd>{cohort.mature}</dd></div><div><dt>Average gross reference return</dt><dd>{exactPercent(cohort.averageGrossReturnPct)}</dd></div></dl>
 <OutcomeCounts counts={cohort.counts}/>
 {!cohort.mature&&<p className="filter-hint">No mature calls yet. Results appear once qualified calls have a complete future price path.</p>}
 </>:<p className="filter-hint">No comparable earlier calls. Similarity requires the same action, frozen sector and corroborated event type.</p>}
 <details className="performance-method"><summary>How these outcomes are measured</summary><p>One shared opportunity is one call. A first target before a stop counts as a target hit; mature horizon outcomes remain in the denominator. The horizon is fifty-six calendar days after a valid future entry. Only verified end-of-day closes count. Missing and unfilled paths are excluded, with their counts shown.</p><p>Reference returns use raw entry and exit closes, excluding fees and dividends. They are research diagnostics, not paper-account returns. Similar-call results use earlier calls in the same frozen cohort and policy.</p></details>
 {!similar&&state.items.length>0&&<div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable performance table"><table className="performance-table"><caption>Recorded research calls</caption><thead><tr><th>Stock</th><th>Outcome</th><th>Entry / exit date</th><th>Gross return</th></tr></thead><tbody>{state.items.map((item,i)=><tr key={`${item.symbol}:${item.createdAt}:${i}`}><td><Link href={`/why?symbol=${encodeURIComponent(item.symbol)}`}>{item.symbol}</Link></td><td>{item.status}</td><td>{item.entryDate??'Unavailable'} / {item.exitDate??'Pending'}</td><td>{exactPercent(item.grossReturnPct)}</td></tr>)}</tbody></table></div>}
 </Card>;
}
export function RaceDashboard({state,compact=false}:{state:RaceState;compact?:boolean}){
 // Floating point is used only for bounded bar geometry; labels and financial
 // calculations retain the backend's exact decimal strings.
 const geometry=(value:string|null)=>{const n=value===null?NaN:Number(value);return Number.isFinite(n)?n:null;};
 const extent=Math.max(1,...state.rows.map(row=>Math.abs(geometry(row.ngnReturn)??0)));
 return <Card title={state.scope==='mine'?'You vs AI':'The race'} kicker="Simulation, dummy money">
 {state.unavailable?<p role="status">Race data is temporarily unavailable.</p>:<>
 <p className="source-note">As of {date(state.asOf)}{state.interval?` · Common period ${state.interval.start} to ${state.interval.end}`:' · A common comparison period is not available yet.'}</p>
 {!compact&&<p className="filter-hint">{state.definition}</p>}
 <ul className="race-bars" aria-label="NGN return comparison">{state.rows.map(row=>{const value=geometry(row.ngnReturn),width=value===null?0:Math.abs(value)/extent*50;return <li key={row.id}><span>{row.label}</span><span className="race-bar-track" aria-hidden="true"><span className={`race-bar-fill ${row.id==='shared'?'race-bar-ai':row.id==='mine'?'race-bar-mine':row.id==='ngx_asi'?'race-bar-asi':'race-bar-bill'}`} style={{width:`${width}%`,left:`${value!==null&&value<0?50-width:50}%`}}/></span><strong>{exactPercent(row.ngnReturn)}</strong></li>;})}</ul>
 <details className="performance-method"><summary>Values and valuation coverage</summary><div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable performance table"><table className="performance-table"><caption>Comparable returns · ₦1,000,000 reference</caption><thead><tr><th>Account / benchmark</th><th>NGN return</th><th>USD return</th>{!compact&&<><th>NGN reference value</th><th>USD reference value</th><th>Observed max drawdown</th></>}</tr></thead><tbody>{state.rows.map(row=><tr key={row.id} className={row.id==='shared'?'race-ai-row':undefined}><th scope="row">{row.label}</th><td>{exactPercent(row.ngnReturn)}</td><td>{exactPercent(row.usdReturn)}</td>{!compact&&<><td>{exactAmount(row.ngnReference)}</td><td>{exactAmount(row.usdReference,'USD')}</td><td>{exactPercent(row.observedDrawdown)}<small>{row.points} points · {row.gaps} missing sessions</small></td></>}</tr>)}</tbody></table></div></details>
 {!compact&&state.sinceInception.length>0&&<div className="inception-grid">{state.sinceInception.map(row=><div key={row.label}><h3>{row.label} · since activation</h3><p className="source-note">Opened {date(row.openedAt)} · As of {date(row.asOf)}</p><p>{exactAmount(row.equity)} · {exactPercent(row.returnPct)}</p><p className="filter-hint">Opening dummy cash {exactAmount(row.openingEquity)}. This separate period is not ranked against a different start date.</p></div>)}</div>}
 <ul className="research-reasons">{[...new Set([...state.reasons,...state.rows.flatMap(row=>row.reasons)])].map((reason,i)=><li key={i}>{reason}</li>)}</ul>
 </>}
 {!compact&&<details className="performance-method"><summary>Dates, benchmarks and drawdown</summary><p>Comparisons need two distinct genuine common session dates after activation. Benchmark and exchange-rate gaps never move the account comparison dates. NGX ASI is a price index; T-bills use a verified net total-return index, never an assumed yield curve. USD values use dated CBN NFEM rates in naira per US dollar.</p><p>Drawdown is observed from complete stored valuations. Missing sessions are disclosed; a gapped path cannot establish the full-period maximum. No pre-activation performance, interpolation or annualization is invented.</p></details>}
 {compact&&<Link className="text-link" href="/paper">View the shared race →</Link>}
 </Card>;
}
export function VetoPanel({state}:{state:VetoState}){
 return <Card title="Your vetoes" kicker="Private · Independent rejected-BUY outcomes">
 {state.unavailable?<p role="status">Your veto statistics are temporarily unavailable.</p>:<>
 <p className="source-note">{state.asOf?`As of ${date(state.asOf)}`:'No veto outcomes have been evaluated yet.'} · Simulation, dummy money</p>
 <dl className="performance-metrics"><div><dt>Approved closed lots · {state.approved.closed}</dt><dd>{exactAmount(state.approved.netPnl)}</dd></div><div><dt>Independent completed veto outcomes · {state.counts.completed}</dt><dd>{exactAmount(state.netPnl)}</dd></div><div><dt>Profitable veto outcomes</dt><dd>{exactPercent(state.profitableHitRate)}</dd></div><div><dt>Average win / average loss</dt><dd>{state.averageWinLossRatio??'Unavailable'}</dd></div></dl>
 <p className="filter-hint">Approved lots: {state.approved.open} open · {state.approved.partial} partial · {state.approved.unfilled} unfilled. Rejected BUYs: {state.counts.wins} profitable · {state.counts.losses} losing · {state.counts.breakEven} break-even · {state.counts.pending} pending · {state.counts.open} open · {state.counts.partial} partial · {state.counts.unfilled} unfilled · {state.counts.incomplete} incomplete · {state.counts.unsupportedExit} rejected exits excluded</p>
 <p className="filter-hint">Actual shared-AI overlap: {state.aiOverlap.closed} matched closed lots · {exactAmount(state.aiOverlap.netPnl)}. A rejected proposal alone does not prove the AI traded it.</p>
 {!state.counts.completed&&<p className="filter-hint">No completed rejected-BUY outcomes yet. Data appears once rejected proposals have complete eligible future observations.</p>}
 <details className="performance-method"><summary>Independent counterfactual, not portfolio wealth</summary><p>Each rejected BUY is evaluated separately using its frozen quantity, verified fees, adverse slippage and independent volume capacity. The position closes at a subsequent end-of-day first target, stop or fifty-six-day horizon, carrying partial exits forward. This diagnostic is not the real account’s three-tranche strategy or a guarantee of a stop price.</p><p>Totals are independent hypothetical outcomes, not an investable portfolio or achievable wealth. Rejected sell/trim decisions have no invented counterfactual P&amp;L. Actual approved lots and genuinely matched AI lots are reported separately.</p></details>
 {state.items.length>0&&<div className="table-scroll" tabIndex={0} role="region" aria-label="Scrollable performance table"><table className="performance-table"><caption>Your rejected BUY observations</caption><thead><tr><th>Stock</th><th>Outcome</th><th>Quantity</th><th>Entry / exit</th><th>Net P&amp;L</th></tr></thead><tbody>{state.items.map((item,i)=><tr key={`${item.symbol}:${i}`}><td>{item.symbol}</td><td>{item.status}</td><td>{item.quantity??'Unavailable'}</td><td>{item.entryDate??'Unavailable'} / {item.exitDate??'Pending'}</td><td>{exactAmount(item.netPnl)}</td></tr>)}</tbody></table></div>}
 </>}
 </Card>;
}
