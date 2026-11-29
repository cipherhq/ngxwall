import Link from 'next/link';
import type { PublicPrice } from '@/lib/market/queries';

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

/** Wall-only sector geometry. Missing caps/classification never imply a weighted return. */
export function SectorTreemap({prices}:{prices:PublicPrice[]}) {
 const groups=new Map<string,PublicPrice[]>();
 for(const p of prices){const key=p.sector?.trim()||'Unclassified';groups.set(key,[...(groups.get(key)??[]),p]);}
 const entries=[...groups].map(([sector,rows])=>{
  const weighted=sector!=='Unclassified'&&rows.every(p=>!p.stale&&p.marketCap!==null&&p.marketCap>0&&p.changePct!==null);
  const cap=weighted?rows.reduce((n,p)=>n+p.marketCap!,0):null;
  const change=cap?rows.reduce((n,p)=>n+p.marketCap!*p.changePct!,0)/cap:null;
  return {sector,rows,cap,change};
 }).sort((a,b)=>(b.cap??0)-(a.cap??0)||a.sector.localeCompare(b.sector));
 const complete=entries.length>0&&entries.every(e=>e.cap!==null);
 const boxes=new Map<string,{left:string;top:string;width:string;height:string}>();
 // Recursively bisect the longest axis; each rectangle retains its exact cap share.
 const partition=(rows:typeof entries,x:number,y:number,w:number,h:number):void=>{
  if(rows.length===1){boxes.set(rows[0].sector,{left:`${x}%`,top:`${y}%`,width:`${w}%`,height:`${h}%`});return;}
  const sum=rows.reduce((n,e)=>n+e.cap!,0);let split=1,first=rows[0].cap!;
  while(split<rows.length-1&&Math.abs(first+rows[split].cap!-sum/2)<Math.abs(first-sum/2)){first+=rows[split].cap!;split++;}
  const ratio=first/sum;
  if(w*2>=h){partition(rows.slice(0,split),x,y,w*ratio,h);partition(rows.slice(split),x+w*ratio,y,w*(1-ratio),h);}
  else{partition(rows.slice(0,split),x,y,w,h*ratio);partition(rows.slice(split),x,y+h*ratio,w,h*(1-ratio));}
 };
 if(complete)partition(entries,0,0,100,100);
 return <><p className="source-note">Source: NGX, end of day · {complete?'Size by recorded market cap · color by weighted change':'Market-cap weights unavailable; neutral groups shown'}</p>{prices.some(p=>p.stale)&&<p className="source-note"><span className="stale-badge">Stale</span> · As of {[...new Set(prices.filter(p=>p.stale).map(p=>p.asOfLabel))].join('; ')}</p>}<div className={'sector-treemap'+(complete?' sector-weighted':'')}>{entries.length?entries.map(e=><Link key={e.sector} href={'/screener?sector='+encodeURIComponent(e.sector==='Unclassified'?'':e.sector)} aria-label={`${e.sector}: ${e.change===null?'Change unavailable':e.change.toFixed(2)+'%'}. ${e.rows.map(p=>p.symbol+' · '+p.asOfLabel+(p.stale?' · Stale':'')).join('; ')}`} className={'sector-tile '+(complete&&(parseFloat(boxes.get(e.sector)!.height)<45||parseFloat(boxes.get(e.sector)!.width)<20)?'sector-small ':'')+(!complete||e.change===null?'':e.change>0?'move-up':e.change<0?'move-down':'')} style={complete?boxes.get(e.sector):undefined}><strong>{e.sector}</strong><span>{e.change===null?'Change unavailable':`${e.change>0?'+':''}${e.change.toFixed(2)}%`}</span><small>{e.rows.length} stocks · {e.rows.every(p=>!p.stale)?'Verified close':'Includes stale prices'}</small><small>{[...new Set(e.rows.map(p=>p.asOfLabel))].join(' · ')}</small></Link>):<div className="sector-tile"><strong>Sectors unavailable</strong><span>Price unavailable. Last known date unavailable.</span></div>}</div><details className="sector-coverage"><summary>Prices, dates and sector coverage</summary>{entries.map(e=><p className="source-note" key={e.sector}>{e.sector}: {e.rows.map(p=>`${p.symbol} · ₦${p.price.toLocaleString('en-US')} · ${p.asOfLabel}${p.stale?' · Stale':''}`).join('; ')}</p>)}</details></>;
}
