import Link from 'next/link';
import type {StockSignal} from '@/lib/signals/queries';
import {moneyDisplay} from '@/lib/portfolio/policy.mjs';
export function WallIdeas({signals,unavailable}:{signals:StockSignal[];unavailable:boolean}){
 const eligible=signals.filter(s=>s.score!==null&&s.levels!==null&&!s.stale).sort((a,b)=>b.score!-a.score!||a.symbol.localeCompare(b.symbol)).slice(0,5);
 if(unavailable)return <p>Signals are temporarily unavailable.</p>;
 if(!eligible.length)return <p className="filter-hint">No stocks meet all signal and house-rule checks yet. Scores need fresh prices, complete history, sourced fundamentals and corroborated news.</p>;
 const money=(v:number|null)=>v===null?'Unavailable':moneyDisplay(String(v));
 return <div className="table-wrap desktop-ideas" tabIndex={0} role="region" aria-label="Top research ideas"><table><caption>Qualified reference research · AI paper account levels · Simulation, dummy money</caption><thead><tr>{['Stock','Eligibility','Score','Close','Reference entry','Stop','Why'].map(h=><th scope="col" key={h}>{h}</th>)}</tr></thead><tbody>{eligible.map(s=><tr key={s.symbol}><th scope="row"><Link href={'/stock?symbol='+encodeURIComponent(s.symbol)}>{s.symbol}</Link><small className="table-meta">{s.name}</small></th><td>Qualified research</td><td>{s.score}</td><td>{money(s.price)}<small className="table-meta">Close, {s.tradeDate}</small></td><td>{money(s.levels!.entry)}</td><td>{money(s.levels!.stop)}</td><td><Link href={'/why?symbol='+encodeURIComponent(s.symbol)}>View evidence</Link></td></tr>)}</tbody></table><p className="filter-hint">Reference levels are not fills or guarantees. Your private sizing remains on the stock research page under your own Rules.</p></div>;
}
