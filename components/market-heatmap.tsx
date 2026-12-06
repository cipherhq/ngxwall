import Link from 'next/link';
import type { PublicPrice } from '@/lib/market/queries';
import {sectorHeatmap,type WallHeatmapState,type HeatmapGroup,type HeatmapRow}from'@/lib/market/heatmap.mjs';

/** Missing metadata is a display group, never an inferred sector. */
export function MarketHeatmap({ prices, previewLimit }: { prices: PublicPrice[]; previewLimit?: number }) {
  const shown=previewLimit===undefined?prices:[...prices].sort((a,b)=>a.symbol.localeCompare(b.symbol)).slice(0,previewLimit);
  const groups = new Map<string, PublicPrice[]>();
  for (const price of shown) {
    const sector = price.sector?.trim() || 'Unclassified';
    const group = groups.get(sector) ?? [];
    group.push(price);
    groups.set(sector, group);
  }
  if (!prices.length) return <p className="filter-hint">Price unavailable. Last known date unavailable.</p>;
  return <><p className="source-note">Source: NGX, end of day</p>{shown.length<prices.length&&<p className="source-note">Alphabetical preview · {shown.length} of {prices.length} stocks. Explore Screener for the complete market.</p>}{[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([sector, rows]) =>
    <section className="heatmap-sector" key={sector}><h3>{sector}</h3><div className="heatmap-grid">{rows.map(price =>
      <Link href={`/stock?symbol=${encodeURIComponent(price.symbol)}`} className={`heatmap-cell ${price.changePct !== null && price.changePct > 0 ? 'move-up' : price.changePct !== null && price.changePct < 0 ? 'move-down' : ''}`} key={price.symbol}>
        <strong>{price.symbol}</strong><span>₦{price.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <span>{price.changePct === null ? 'Change unavailable' : `${price.changePct.toFixed(2)}%`}</span>
        <small>{price.asOfLabel} {price.stale && <span className="stale-badge">Stale</span>}</small>
      </Link>)}</div></section>)}</>;
}

/** Wall-only geometry consumes one proved session, never the general registry reader. */
const sectorLink=(sector:string)=>'/screener?sector='+encodeURIComponent(sector==='Unclassified'?'':sector);
function rowText(p:HeatmapRow){return p.symbol+' · '+(p.price===null?'Price unavailable':'₦'+p.price.toLocaleString('en-US'))+' · '+p.asOfLabel+(p.stale?' · Stale':'');}
function groupText(e:HeatmapGroup){return e.sector+': '+(e.change===null?'Change unavailable':e.change.toFixed(2)+'%')+'. '+e.rows.map(rowText).join('; ');}
export function SectorTreemap({state}:{state:WallHeatmapState}){
 const model=sectorHeatmap(state),groups=[...model.weighted,...model.unweighted];
 return <><p className="source-note">Source: NGX, end of day · {model.weighted.length?'Size by verified market cap · color by weighted change':'Current market-cap weights unavailable'}</p>
  {state.backendError&&<p className="filter-hint">Heatmap data is temporarily unavailable.</p>}
  {!state.verified&&<p className="filter-hint">Current weights unavailable. A complete verified session is required.</p>}
  {state.session&&<p className="source-note">As of {state.current[0]?.asOfLabel??state.session.date} · Weighted coverage: {model.weightedCount} of {model.currentCount} stored session stocks.{model.partial?' Partial verified-cap coverage: areas compare only the weighted subset, not the whole market.':''}</p>}
  <div className={'sector-treemap'+(model.weighted.length?' sector-weighted':'')} aria-label="Verified current-session sector market caps">
   {model.weighted.length?model.weighted.map(e=>{const small=parseFloat(e.box!.height)<45||parseFloat(e.box!.width)<20,tiny=parseFloat(e.box!.height)<9||parseFloat(e.box!.width)<9;
    return <Link key={e.sector} href={sectorLink(e.sector)} aria-label={groupText(e)} className={'sector-tile '+(e.change===null?'':e.change>0?'move-up':e.change<0?'move-down':'')+(small?' sector-small':'')+(tiny?' sector-tiny':'')} style={e.box}>
     <strong>{e.sector}</strong><span>{e.change===null?'Change unavailable':`${e.change>0?'+':''}${e.change.toFixed(2)}%`}</span><small>{e.rows.length} stocks · Verified close</small><small>{e.rows[0].asOfLabel}</small>
    </Link>;}):<div className="sector-tile"><strong>Sectors unavailable</strong><span>No supported fresh market-cap denominator is available.</span></div>}
  </div>
  {model.unweighted.length>0&&<section className="sector-unweighted" aria-label="Unweighted current coverage"><h3>Unweighted current coverage</h3><p className="source-note">These groups have no area in the weighted chart.</p><ul>{model.unweighted.map(e=><li key={e.sector}><Link href={sectorLink(e.sector)}>{e.sector}</Link> · {e.rows.length} stocks · {e.reason??'Market-cap coverage unavailable'} · Change unavailable</li>)}</ul></section>}
  <details className="sector-coverage"><summary>Prices, dates and sector coverage{model.excluded.length>0?` · ${model.excluded.length} outside current weights`:''}</summary>
   {groups.map(e=><section key={e.sector}><h3>{e.sector}{e.cap===null?' · Unweighted':''}</h3><ul>{e.rows.map(p=><li key={p.symbol}><Link href={'/stock?symbol='+encodeURIComponent(p.symbol)}>{p.symbol}</Link> · {p.price===null?'Price unavailable':'₦'+p.price.toLocaleString('en-US')} · {p.asOfLabel}{p.stale&&<> · <span className="stale-badge">Stale</span></>}</li>)}</ul></section>)}
   {model.excluded.length>0&&<section><h3>Outside current weights</h3><p className="source-note">Recorded observations are retained. Their absence from this session does not establish listing status.</p><ul>{model.excluded.map(p=><li key={p.symbol}><Link href={'/stock?symbol='+encodeURIComponent(p.symbol)}>{p.symbol}</Link> · {p.price===null?'Price unavailable':'₦'+p.price.toLocaleString('en-US')} · {p.asOfLabel}{p.stale&&<> · <span className="stale-badge">Stale</span></>}</li>)}</ul></section>}
  </details></>;
}
