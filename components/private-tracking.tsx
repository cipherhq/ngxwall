import {RefreshForm} from '@/components/auto-refresh';
import Link from 'next/link';
import type {GoalState,PortfolioState} from '@/lib/portfolio/queries';
import type {PaperState} from '@/lib/paper/queries';
import {moneyDisplay} from '@/lib/portfolio/policy.mjs';
import {Card,SectionLink} from './market-ui';
import {decidePaper} from '@/app/(protected)/paper/actions';
import {watTime} from './forecast-report';

export const money=(v:string|null)=>moneyDisplay(v);
export const closeLabel=(date:string|null)=>date?'Close, '+new Date(date+'T00:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'}):'Last known date unavailable';
const pct=(v:string|null)=>v===null?'Unavailable':`${v}%`;
function bar(value:string|null){
 // Bounded visual geometry only; financial text and arithmetic remain exact strings.
 if(value===null||value.startsWith('-'))return 0;
 const whole=BigInt(value.split('.')[0]);return whole>=100n?100:Number(whole);
}
export function GoalSummary({state,compact=false}:{state:GoalState;compact?:boolean}){
 if(compact)return <Card title="Your goal" kicker="Private · Real portfolio, not paper money" className="goal-overview">
 <div className="goal-topline"><div><p className="source-note">{state.goal?`${state.goal.startDate} → ${state.goal.endDate}`:'Configure your starting amount, target and dates'}</p><p className="goal-value">{state.goal?money(state.currentValue):'—'}</p></div><dl className="goal-key-stats"><div><dt>Target</dt><dd>{state.goal?money(state.goal.targetValue):'Not set'}</dd></div><div><dt>To go</dt><dd>{state.goal?money(state.remaining):'Unavailable'}</dd></div></dl></div>
 <div className="goal-plot-frame">{state.history.length>=2?<GoalObservationPlot history={state.history}/>:<p>{state.unavailable?'Your goal is temporarily unavailable.':state.goal?'Recorded values appear after two eligible session observations. No history is estimated.':'Set your starting amount, target and dates to track your own portfolio. No history is estimated.'}</p>}</div>
 <div className="chart-legend"><span>● Your marked value</span><span>ASI / USD references require matching observations</span></div>
 <div className="goal-footer"><SectionLink href="/goal">{state.goal?'View your goal':'Set your goal'}</SectionLink><details className="goal-provenance"><summary>Sources and progress</summary><p className="source-note">Source: NGX, end of day · Verified stock close dates: {(state.markDates??[]).join(', ')||'None available'} · Cash recorded as of {state.cashAsOf??'not configured'}.</p><p className="source-note">{state.goal?`${state.goal.startDate} → ${state.goal.endDate} · Starting reference ${money(state.goal.startValue)} · Progress ${pct(state.progressPct)}. `:''}Progress includes your manual holding and cash updates. It is not an investment return or a forecast.</p>{state.reasons.map((reason,i)=><p className="source-note" key={i}>{reason}</p>)}</details></div>
 </Card>;

 return <Card title="Your goal" kicker="Private · Real portfolio, not paper money" className={compact?'goal-overview':''}>
 {state.unavailable?<p role="status">Your goal is temporarily unavailable.</p>:!state.goal?<><p className="filter-hint">Set your starting amount, target and dates to track your own portfolio.</p><SectionLink href="/goal">Set your goal</SectionLink></>:<>
 <p className="source-note">{state.goal.startDate} → {state.goal.endDate} · Starting reference {money(state.goal.startValue)}</p>
 <dl className="tracking-summary"><div><dt>Current marked value</dt><dd>{money(state.currentValue)}</dd></div><div><dt>Your target</dt><dd>{money(state.goal.targetValue)}</dd></div><div><dt>Remaining</dt><dd>{money(state.remaining)}</dd></div><div><dt>Progress from starting reference</dt><dd>{pct(state.progressPct)}</dd></div></dl>
 <p className="source-note">Source: NGX, end of day · Verified stock close dates: {(state.markDates??[]).join(', ')||'None available'} · Cash recorded as of {state.cashAsOf??'not configured'}.</p>
 {state.progressPct!==null&&<div className="goal-progress" role="img" aria-label={`Progress toward your goal: ${pct(state.progressPct)}`}><span style={{width:`${bar(state.progressPct)}%`}}/></div>}
 <p className="filter-hint">Progress includes your manual holding and cash updates. It is not an investment return or a forecast.</p>
 {!compact&&<p className="source-note">Your starting amount is your entered reference; it does not create historical portfolio observations.</p>}
 {state.reasons.map((reason,i)=><p className="source-note" key={i}>{reason}</p>)}
 {compact&&<SectionLink href="/goal">View your goal</SectionLink>}
 </>}

 </Card>;
}
export function PortfolioSummary({state}:{state:PortfolioState}){
 return <Card title="Portfolio value" kicker="Private · NGX / NGN · Manually recorded holdings">
 {state.unavailable?<p role="status">Your portfolio is temporarily unavailable.</p>:<>
 <dl className="tracking-summary"><div><dt>Total marked value</dt><dd>{money(state.totalValue)}</dd></div><div><dt>Recorded cash</dt><dd>{state.cash?money(state.cash.amount):'Not configured'}</dd></div><div><dt>Unrealized holdings difference</dt><dd>{money(state.unrealizedPnl)}</dd></div></dl>
 <p className="filter-hint">Marked value uses verified end-of-day closes. Unrealized difference is marked holdings minus your entered fee-inclusive cost; it excludes dividends, realized sales and estimated selling fees.</p>
 {state.reasons.map((reason,i)=><p className="source-note" key={i}>{reason}</p>)}
 </>}
 </Card>;
}
export function Allocation({state}:{state:PortfolioState}){
 const open=state.positions.filter(p=>BigInt(p.quantity)>0n);
 const complete=!state.unavailable&&open.length>0&&open.every(p=>p.value!==null&&!p.stale);
 return <Card title="Allocation" kicker="Current holdings by recorded sector">
 {!complete?<p className="filter-hint">Complete allocation appears once your open holdings have fresh verified prices. Unknown sectors remain Unclassified.</p>:<ul className="tracking-allocation">{open.map(p=><li key={p.symbol}><Link href={`/stock?symbol=${encodeURIComponent(p.symbol)}`}>{p.symbol}</Link><span>{p.sector||'Unclassified'}</span><strong>{money(p.value)}</strong></li>)}</ul>}
 <p className="source-note">Cash is separate from holdings. No missing holding is treated as zero.</p>
 </Card>;
}
export function GoalHistory({state}:{state:GoalState}){
 return <Card title="Recorded progress" kicker="Actual observations for your current goal revision">
 {state.history.length<2?<p className="filter-hint">History appears once two distinct eligible session dates have been recorded. No past values are estimated.</p>:<>
 <p className="source-note">Only genuine observations are shown; missing sessions are gaps. Changing your goal starts a new series and preserves earlier records.</p>
 <GoalObservationPlot history={state.history}/>
 <div className="table-wrap tracking-history" tabIndex={0} role="region" aria-label="Your recorded portfolio values"><table><caption>Marked values include manual changes; these are not investment returns</caption><thead><tr><th scope="col">Session</th><th scope="col">Marked value</th><th scope="col">Recorded at</th></tr></thead><tbody>{state.history.map(p=><tr key={p.id}><th scope="row">{p.date}</th><td>{money(p.value)}</td><td>{watTime(p.observedAt)}</td></tr>)}</tbody></table></div>
 </>}
 <dl className="research-facts section-gap"><div><dt>Value change including manual updates</dt><dd>{pct(state.comparison?.portfolioValueChangePct??null)}</dd></div><div><dt>NGX ASI price-index reference change</dt><dd>{pct(state.comparison?.asiChangePct??null)}</dd></div><div><dt>USD value change including manual updates</dt><dd>{pct(state.comparison?.usdValueChangePct??null)}</dd></div></dl>
 <p className="filter-hint">{state.comparison?`Fixed observed period: ${state.comparison.start} → ${state.comparison.end}. `:'A common observed period is not yet available. '}Reference inputs need those exact dates. Missing ASI or CBN NFEM observations stay unavailable; no outperformance or cash-flow-adjusted return is claimed.</p>
 </Card>;
}
export function GoalObservationPlot({history}:{history:GoalState['history']}){
 if(history.length<2)return null;
 const scale=(v:string)=>{const [a,b='']=v.split('.');return BigInt(a)*10000n+BigInt(b.padEnd(4,'0'));};
 const values=history.map(p=>scale(p.value)),low=values.reduce((a,b)=>a<b?a:b),high=values.reduce((a,b)=>a>b?a:b);
 const times=history.map(p=>Date.parse(p.date+'T00:00:00Z')),start=Math.min(...times),end=Math.max(...times);
 if(!Number.isFinite(start)||!Number.isFinite(end)||start===end)return null;
 return <figure className="goal-chart"><svg viewBox="0 0 600 180" role="img" aria-label="Recorded marked portfolio values. Only observed points are shown, without joining missing sessions."><line x1="20" y1="160" x2="580" y2="160" stroke="currentColor" opacity="0.25"/>{history.map((p,i)=>{
  // Ratios are clamped/scaled before conversion for SVG geometry only.
  const y=high===low?90:160-Number((values[i]-low)*14000n/(high-low))/100;
  const x=20+(times[i]-start)/(end-start)*560;
  return <circle key={p.id} cx={x} cy={y} r="4" fill="currentColor"><title>{p.date+' · '+money(p.value)}</title></circle>;
 })}</svg><figcaption>{history[0].date} → {history[history.length-1].date} · Dated observations; manual changes included</figcaption></figure>;
}
export function WaitingPaper({state}:{state:PaperState}){
 const pending=state.proposals.filter(p=>p.status==='pending');
 return <Card title="Paper trades waiting" kicker="Private approval account · Simulation, dummy money">
 {state.unavailable?<p>Private paper proposals are temporarily unavailable.</p>:!state.account?<p className="filter-hint">Start your private approval account to review qualified proposals.</p>:!pending.length?<p className="filter-hint">No proposals are waiting for your decision. Only qualified, unexpired proposals appear.</p>:<ul className="pending-proposals">{pending.map(p=><li key={p.id}><h3>{p.symbol} · {p.side}</h3><p>{p.quantity} whole shares · Limit {money(p.limit)} · Stop {money(p.stop)}</p><p>{p.reason}</p><p className="source-note">Expires {watTime(p.expiresAt)}</p><RefreshForm action={decidePaper} className="paper-decision"><input type="hidden" name="proposal" value={p.id}/><label>Whole-share quantity (maximum {p.quantity})<input name="quantity" inputMode="numeric" type="number" min="1" max={p.quantity} step="1" required defaultValue={p.quantity}/></label><button name="decision" value="approve">Approve quantity</button><button name="decision" value="reject" formNoValidate className="secondary-button">Reject proposal</button></RefreshForm></li>)}</ul>}
 <SectionLink href="/paper/mine">View your approval account</SectionLink>
 </Card>;
}
