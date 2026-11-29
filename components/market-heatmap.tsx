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
