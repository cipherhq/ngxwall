import {requireUser} from '@/lib/auth/session';
import {ownerFacts} from '@/lib/market/provider';
import {refreshReadFailed} from '@/lib/refresh/read-state';
import {withRefreshReceipt} from '@/lib/refresh/server';
import {RefreshForm} from '@/components/auto-refresh';
import Link from 'next/link';
import type {ReactNode} from 'react';
import { MarketHeatmap } from '@/components/market-heatmap';
import { Card, PageHeading } from '@/components/market-ui';
import { getPublicMarket, type PublicPrice } from '@/lib/market/queries';

type Params = Record<string, string | string[] | undefined>;
const advancedFields = ['sector','cap_min','cap_max','price_min','price_max','change_min','change_max','volume_min','pe_min','pe_max','yield_min','position','within_pct','score_min','sentiment','liquid'] as const;
const presetIds = ['score','dividend','momentum','value'];
function activeAdvanced(params:Params,key:typeof advancedFields[number]) { return Object.hasOwn(params,key)&&typeof params[key]==='string'&&params[key].trim()!==''; }
function single(value: string | string[] | undefined) { return typeof value === 'string' ? value : ''; }
function numberFilter(value: string, signed=false): number | null { if (!value.trim()) return null; const n = Number(value); return Number.isFinite(n) && (signed || n >= 0) ? n : null; }
function value(v:number|null, format:(n:number)=>string = n=>n.toLocaleString('en-US')) { return v===null ? '—' : format(v); }
function Range({name,label,disabled,signed=false,params}:{name:string;label:string;disabled:boolean;signed?:boolean;params:Params}) { return <label>{label}<input name={name} type="number" min={signed ? undefined : 0} step="any" defaultValue={single(params[name])} disabled={disabled}/></label>; }
function ScreenControls({params,prices,enabled,children}:{params:Params;prices:PublicPrice[];enabled:boolean;children?:ReactNode}) {
  const sectors=[...new Set(prices.map(p=>p.sector).filter((v):v is string=>Boolean(v)))].sort();
  const missingSector=activeAdvanced(params,'sector')&&!sectors.includes(single(params.sector));
  const has=(key:keyof PublicPrice)=>prices.some(p=>p[key]!==null && p[key]!==undefined);
  const volume=prices.some(p=>p.volume!==null && p.avgVolume20!==null && p.avgVolume20>0);
  const range=prices.some(p=>p.high52!==null && p.low52!==null);
  const disabledFields = {
    sector: !enabled||!sectors.length,
    cap_min: !enabled||!has('marketCap'),
    cap_max: !enabled||!has('marketCap'),
    price_min: !enabled,
    price_max: !enabled,
    change_min: !enabled||!has('changePct'),
    change_max: !enabled||!has('changePct'),
    volume_min: !enabled||!volume,
    pe_min: !enabled||!has('pe'),
    pe_max: !enabled||!has('pe'),
    yield_min: !enabled||!has('dividendYield'),
    position: !enabled||!range,
    within_pct: !enabled||!range,
    score_min: !has('score'),
    sentiment: !has('sentiment'),
    liquid: !has('liquid'),
  };
  return <RefreshForm className="screener-form" action="/screener" method="get">
    {single(params.horizon)==='invest'&&<input type="hidden" name="horizon" value="invest"/>}<label className="screener-search">Search stocks<input name="q" maxLength={100} defaultValue={single(params.q)} placeholder="Ticker or company"/></label>{children}<details className="advanced-filters" open={advancedFields.some(key=>activeAdvanced(params,key))}><summary>+ Filter</summary><div className="screener-form"><label>Sector<select name="sector" defaultValue={single(params.sector)} disabled={disabledFields.sector}><option value="">All sectors</option>{missingSector&&<option value={single(params.sector)}>{single(params.sector)} · Unavailable in current data</option>}{sectors.map(s=><option key={s} value={s}>{s}</option>)}</select></label>
    <Range name="cap_min" label="Market cap minimum (₦)" params={params} disabled={disabledFields.cap_min}/><Range name="cap_max" label="Market cap maximum (₦)" params={params} disabled={disabledFields.cap_max}/>
    <Range name="price_min" label="Minimum price (₦)" params={params} disabled={disabledFields.price_min}/><Range name="price_max" label="Maximum price (₦)" params={params} disabled={disabledFields.price_max}/>
    <Range name="change_min" label="Minimum change (%)" params={params} signed disabled={disabledFields.change_min}/><Range name="change_max" label="Maximum change (%)" params={params} signed disabled={disabledFields.change_max}/>
    <Range name="volume_min" label="Relative volume minimum" params={params} disabled={disabledFields.volume_min}/>
    <Range name="pe_min" label="P/E minimum" params={params} signed disabled={disabledFields.pe_min}/><Range name="pe_max" label="P/E maximum" params={params} signed disabled={disabledFields.pe_max}/>
    <Range name="yield_min" label="Minimum dividend yield (%)" params={params} disabled={disabledFields.yield_min}/>
    <label>52-week position<select name="position" defaultValue={single(params.position)} disabled={disabledFields.position}><option value="">Any position</option><option value="high">Near high</option><option value="low">Near low</option></select></label><Range name="within_pct" label="Within (%) of 52-week level" params={params} disabled={disabledFields.within_pct}/>
    <Range name="score_min" label="Minimum signal score" params={params} disabled={disabledFields.score_min}/>
    <label>News sentiment<select name="sentiment" defaultValue={single(params.sentiment)} disabled={disabledFields.sentiment}><option value="">Any sentiment</option><option value="positive">Positive</option><option value="neutral">Neutral</option><option value="negative">Negative</option></select></label>
    <label>Liquidity<select name="liquid" defaultValue={single(params.liquid)} disabled={disabledFields.liquid}><option value="">All stocks</option><option value="yes">Liquid only</option></select></label>
    </div></details>{advancedFields.filter(key=>disabledFields[key]&&activeAdvanced(params,key)).map(key=><input key={key} type="hidden" name={key} value={single(params[key])}/>)}{Object.hasOwn(params,'preset')&&presetIds.includes(single(params.preset))&&<input type="hidden" name="preset" value={single(params.preset)}/>}<input type="hidden" name="view" value={single(params.view)==='heatmap'?'heatmap':'table'}/><button type="submit">Apply</button><Link href={single(params.horizon)==='invest'?'/screener?horizon=invest':'/screener'} className="text-link">Clear</Link>
  </RefreshForm>;
}
async function Screener({ searchParams }: { searchParams: Promise<Params> }) {
  const params=await searchParams, market=await getPublicMarket(undefined,true);
  const investing=single(params.horizon)==='invest';
  const table=single(params.view)!=='heatmap';
  const owner=table&&investing&&market.enabled&&(await requireUser()).role==='owner';
  const link=(horizon:string)=>'/screener?'+new URLSearchParams({...Object.fromEntries(Object.entries(params).filter((e):e is [string,string]=>typeof e[1]==='string')),horizon,view:'table'});
  const n=(key:string,signed=false)=>numberFilter(single(params[key]),signed);
  const sector=single(params.sector).slice(0,100), position=single(params.position), sentiment=single(params.sentiment), liquid=single(params.liquid), within=n('within_pct');
  const preset=single(params.preset);
  const search=single(params.q).trim().slice(0,100).toLocaleLowerCase('en-US');
  const needsDistance=(position==='high'||position==='low') && within===null;
  const prices=market.prices.filter(p=>{
    if(needsDistance)return false;
    if(search&&!p.symbol.toLocaleLowerCase('en-US').includes(search)&&!p.name.toLocaleLowerCase('en-US').includes(search))return false;
    if((preset==='score'&&p.score===null)||(preset==='dividend'&&p.dividendYield===null)||(preset==='momentum'&&p.momentum20Pct===null)||(preset==='value'&&(p.pe===null||p.pe<=0)))return false;
    const inRange=(v:number|null,min:number|null,max:number|null)=> (min===null&&max===null) || (v!==null && (min===null||v>=min) && (max===null||v<=max));
    if(sector && p.sector!==sector)return false;
    if(!inRange(p.price,n('price_min'),n('price_max'))||!inRange(p.marketCap,n('cap_min'),n('cap_max'))||!inRange(p.changePct,n('change_min',true),n('change_max',true))||!inRange(p.pe,n('pe_min',true),n('pe_max',true))||!inRange(p.dividendYield,n('yield_min'),null)||!inRange(p.score,n('score_min'),null))return false;
    if(n('volume_min')!==null && (p.volume===null || p.avgVolume20===null || p.avgVolume20<=0 || p.volume/p.avgVolume20<n('volume_min')!))return false;
    if((position==='high'||position==='low') && within!==null){const level=position==='high'?p.high52:p.low52;if(level===null||level<=0||Math.abs(p.price-level)/level*100>within)return false;}
    if(['positive','neutral','negative'].includes(sentiment)&&p.sentiment!==sentiment)return false;
    if(liquid==='yes'&&p.liquid!==true)return false;
    return true;
  });
  const shareParams = new URLSearchParams();
  for (const [key,val] of Object.entries(params)) if (typeof val === 'string' && val.length <= 100) shareParams.set(key,val);
  if(preset==='score')prices.sort((a,b)=>(b.score??-Infinity)-(a.score??-Infinity));
  if(preset==='dividend')prices.sort((a,b)=>(b.dividendYield??-Infinity)-(a.dividendYield??-Infinity));
  if(preset==='momentum')prices.sort((a,b)=>(b.momentum20Pct??-Infinity)-(a.momentum20Pct??-Infinity));
  if(preset==='value')prices.sort((a,b)=>(a.pe??Infinity)-(b.pe??Infinity));
  if(!preset&&investing)prices.sort((a,b)=>(b.valuation??-1)-(a.valuation??-1)||(b.marketCap??-1)-(a.marketCap??-1)||a.symbol.localeCompare(b.symbol));
  const pageCount=Math.max(1,Math.ceil(prices.length/5));
  const requested=single(params.page);
  const page=/^[1-9][0-9]{0,3}$/.test(requested)?Math.min(pageCount,Number(requested)):1;
  const visible=owner?prices.slice((page-1)*5,page*5):prices;
  const pageLink=(number:number)=>{
    const next=new URLSearchParams(shareParams);
    next.set('page',String(number));
    return '/screener?'+next.toString();
  };
  const results=owner&&visible.length?await ownerFacts(visible.map(p=>p.symbol)):[];
  const facts=new Map(results.map(r=>[r.symbol,r.facts]));
  const vendors=new Map(results.map(r=>[r.symbol,r.vendor]));
  const showVendor=results.some(r=>r.vendor);
  const rangeCell=(p:PublicPrice)=><td>{p.priceWindow?<>₦{p.priceWindow.min} – ₦{p.priceWindow.max}<small className="table-meta">{p.priceWindow.count}/60 closes</small></>:'—'}</td>;
  const pct=(n:number)=>n.toFixed(2)+'%';
  const showValue=visible.some(p=>p.pe!=null||p.primaryFundamental?.pe!=null||p.dividendYield!=null);
  const showFacts=Array.from(facts.values()).some(Boolean);
  const columns=investing?['Market cap','60-session closes',...(showValue?['Valuation / 100','Current P/E','Yield']:[]),...(showFacts?['EPS (₦)','EPS growth YoY','Book/share (₦)','Historical P/E','Results']:[]),...(showVendor?['Vendor P/E','Vendor yield','ROE','NGX Pulse via Investo']:[])]:
    ['Score','Setup','Daily','5 sessions','Momentum','Relative volume','Liquidity','News','Reward / risk','60-session closes'];
  const presets=[{name:'Top score',id:'score',available:prices.some(p=>p.score!==null)},{name:'Dividend',id:'dividend',available:prices.some(p=>p.dividendYield!==null)},{name:'Momentum',id:'momentum',available:prices.some(p=>p.momentum20Pct!==null)},{name:'Value',id:'value',available:prices.some(p=>p.pe!==null)}];
  refreshReadFailed(!market.enabled || market.signalsUnavailable===true);
 return <><PageHeading eyebrow="FIND YOUR NEXT IDEA" title="Screener" description="Explore NGX end-of-day data and market signals."><nav className="view-toggle" aria-label="Screener view">{['table','heatmap'].map(view=><Link key={view} aria-current={(single(params.view)==='heatmap'?'heatmap':'table')===view?'page':undefined} href={'/screener?'+new URLSearchParams({...Object.fromEntries(Object.entries(params).filter((entry):entry is [string,string]=>typeof entry[1]==='string')),view}).toString()}>{view==='table'?'Table':'Heatmap'}</Link>)}</nav></PageHeading><nav className="preset-row" aria-label="Research horizon">
    <Link prefetch={false} aria-current={table&&!investing?'page':undefined} href={link('trade')}>Short-term trading</Link>
    <Link prefetch={false} aria-current={table&&investing?'page':undefined} href={link('invest')}>Long-term investments</Link>
  </nav>{market.signalsUnavailable&&<p className="status-banner" role="status">Signal analysis is temporarily unavailable. Stored prices remain available; score-dependent filters and presets are paused.</p>}<Card className="screen-controls" title="Screen the market" kicker="Filters become available as their data sources connect."><ScreenControls params={params} prices={market.prices} enabled={market.enabled}><div className="preset-row" aria-label="Preset screens">{presets.map(p=>p.available?<Link key={p.id} href={`/screener?preset=${p.id}${investing?'&horizon=invest':''}`}>{p.name}</Link>:<span key={p.id} aria-disabled="true">{p.name}</span>)}</div></ScreenControls>{needsDistance && <p role="status" className="filter-hint">Enter a percentage distance for the 52-week position filter.</p>}</Card>
  {single(params.view)!=='heatmap'&&<div className="section-gap"><Card className="screen-results" title={investing?'Long-term investments':'Short-term trading'} kicker={prices.length+' stocks'}>{market.prices.length ? <><p className="source-note">Source: NGX, end of day</p><p className="filter-hint">{investing?
    'Valuation uses the existing P/E and dividend yield component scaled to 100. Both inputs must be verified. Historical ratios are excluded from the score.':
    'Momentum starts at the oldest verified close in the 20 prior trading sessions. Relative volume compares today with the same sample. A candidate meets the score threshold, has trading levels and passes liquidity checks.'}</p>
    {investing&&!showValue&&<p className="source-note">Current valuation and yield are hidden until verified earnings and dividend records are available.</p>}
    {owner&&prices.length>0&&<nav className="preset-row" aria-label="Investment results">
      {page>1&&<Link prefetch={false} href={pageLink(page-1)}>Previous</Link>}
      <span>{(page-1)*5+1}–{(page-1)*5+visible.length} of {prices.length} stocks</span>
      {page<pageCount&&<Link prefetch={false} href={pageLink(page+1)}>Next</Link>}
    </nav>}
    {owner&&<p className="source-note">Investo · {Array.from(facts.values()).filter(Boolean).length} of {visible.length} stocks on this page have dated results. Search any listed company or browse five at a time. Vendor ratios are dated separately and excluded from scores. Historical P/E is reported for the period shown. EPS growth compares matching periods from the same source with positive prior earnings.</p>}
    <details className="filter-hint"><summary>Why some values are unavailable</summary><p>A dash means the required verified input is unavailable, never zero.</p><ul><li>Change: supplied by the price import or calculated from adjacent verified trading closes.</li><li>Volume and momentum use 15–20 observations from the 20 prior trading sessions. The range shows verified closing prices with a sample count. The 52-week range needs a complete year of verified high/low history.</li><li>P/E and yield: need dated, sourced company fundamentals; the price import does not provide them.</li><li>Sector: needs a verified company classification.</li><li>Sentiment: needs current, ticker-matched evidence corroborated by at least two independent sources.</li><li>Score: needs a fresh close, momentum, volume and liquidity inputs, and sufficient configured coverage. Available fundamentals contribute to the score; qualifying corroborated news can add a bonus. Open a stock’s score explanation to see its missing inputs.</li></ul></details><div className="table-wrap" tabIndex={0} role="region" aria-label="Screener results"><table><caption>NGX stocks matching your filters</caption><thead><tr>{['Stock','Price',...columns].map(v=><th scope="col" key={v}>{v}</th>)}</tr></thead><tbody>{visible.map(p=><tr key={p.symbol}><td><Link href={`/stock?symbol=${encodeURIComponent(p.symbol)}`}>{p.symbol}</Link><small className="table-meta">{p.sector??'Unclassified'} · {p.name}</small></td><td>₦{p.price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}<small className="table-meta">{p.asOfLabel} {p.stale && <span className="stale-badge">Stale</span>}</small></td>{investing?<><td>{value(p.marketCap,x=>'₦'+x.toLocaleString('en-US',{notation:'compact'}))}</td>
    {rangeCell(p)}{showValue&&<><td>{value(p.valuation??null)}</td><td>{value(p.pe??p.primaryFundamental?.pe??null)}{p.primaryFundamental?.pe!==null&&p.primaryFundamental?.pe!==undefined&&<small className="table-meta">{p.pe!==null&&!p.primaryFundamental.complete&&`Owner assertion above; separate primary P/E ${p.primaryFundamental.pe} · `}{p.primaryFundamental.complete?'Primary review':'Primary P/E only'} · {p.primaryFundamental.priceDate} · TTM {p.primaryFundamental.ttmEnd}{p.primaryFundamental.method==='primary_marketcap_ttm_ordinary_v1'?' · Reported-market-cap valuation; approximate source cap':' · Current issued-share valuation'}</small>}</td><td>{value(p.dividendYield,pct)}</td></>}
    {showFacts&&<><td>{value(facts.get(p.symbol)?.eps??null)}</td><td>{value(facts.get(p.symbol)?.growth??null,pct)}</td><td>{value(facts.get(p.symbol)?.book??null)}</td><td>{value(facts.get(p.symbol)?.pe??null)}</td>
    <td>{facts.get(p.symbol)?<>{facts.get(p.symbol)?.period}<small className="table-meta">{facts.get(p.symbol)?.source} · {facts.get(p.symbol)?.kind} {facts.get(p.symbol)?.date}</small></>:facts.has(p.symbol)?'No dated results':'Outside lookup'}</td></>}
    {showVendor&&<><td>{value(vendors.get(p.symbol)?.pe??null)}</td><td>{value(vendors.get(p.symbol)?.yieldPct??null,pct)}</td>
    <td>{value(vendors.get(p.symbol)?.roe??null,pct)}</td><td>{vendors.get(p.symbol)?.date??'—'}</td></>}</>:<>
    <td><Link href={`/why?symbol=${encodeURIComponent(p.symbol)}`}>{p.score===null?'Insufficient data':value(p.score)}</Link></td>
    <td>{p.stale?'Stale':p.score==null?'Insufficient data':p.liquid===false?'Low liquidity':p.qualifies&&p.plan&&p.liquid?'Candidate':'Watch'}</td>
    <td>{value(p.changePct,pct)}</td><td>{p.priceWindow?.five?pct(100*(p.price/p.priceWindow.five-1)):'—'}</td>
    <td>{value(p.momentum20Pct??null,pct)}{p.momentumFrom&&<small className="table-meta">Since {p.momentumFrom}</small>}</td>
    <td>{p.volume!=null&&p.avgVolume20?(p.volume/p.avgVolume20).toFixed(2)+'×':'—'}{p.observed&&<small className="table-meta">{p.observed}/20 sessions</small>}</td>
    <td>{p.liquid==null?'—':p.liquid?'Liquid':'Thin'}</td><td>{p.sentiment??'—'}</td>
    <td>{p.plan&&p.plan.entry>p.plan.stop&&p.plan.target1>p.plan.entry?<>{((p.plan.target1-p.plan.entry)/(p.plan.entry-p.plan.stop)).toFixed(2)}×<small className="table-meta">Entry ₦{p.plan.entry} · Stop ₦{p.plan.stop} · Target ₦{p.plan.target1}</small></>:'—'}</td>
    {rangeCell(p)}</>}</tr>)}</tbody></table></div>{!prices.length && <p className="filter-hint">No stocks match these filters.</p>}</> : <p className="filter-hint">Price unavailable. Last known date unavailable.</p>}</Card></div>}
  {single(params.view)==='heatmap'&&<div className="section-gap"><Card title="Heatmap" kicker="End-of-day change by sector"><MarketHeatmap prices={prices}/></Card></div>}<details className="screen-help"><summary>Data availability and saved screens</summary><p className="filter-hint">Unavailable filters and presets need connected data. Near-high/low requires a percentage distance. <Link href={`/screens?${shareParams.toString()}`}>Save or open your private screens</Link>.</p></details></>;
}

export default withRefreshReceipt(Screener,'/screener');
