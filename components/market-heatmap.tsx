import Link from 'next/link';
import type { PublicPrice } from '@/lib/market/queries';

/** Missing metadata is a display group, never an inferred sector. */
export function MarketHeatmap({ prices }: { prices: PublicPrice[] }) {
  const groups = new Map<string, PublicPrice[]>();
  for (const price of prices) {
    const sector = price.sector?.trim() || 'Unclassified';
    const group = groups.get(sector) ?? [];
    group.push(price);
    groups.set(sector, group);
  }
  if (!prices.length) return <p className="filter-hint">Price unavailable. Last known date unavailable.</p>;
  return <><p className="source-note">Source: NGX, end of day</p>{[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([sector, rows]) =>
    <section className="heatmap-sector" key={sector}><h3>{sector}</h3><div className="heatmap-grid">{rows.map(price =>
      <Link href={`/stock?symbol=${encodeURIComponent(price.symbol)}`} className={`heatmap-cell ${price.changePct !== null && price.changePct > 0 ? 'move-up' : price.changePct !== null && price.changePct < 0 ? 'move-down' : ''}`} key={price.symbol}>
        <strong>{price.symbol}</strong><span>₦{price.price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        <span>{price.changePct === null ? 'Change unavailable' : `${price.changePct.toFixed(2)}%`}</span>
        <small>{price.asOfLabel} {price.stale && <span className="stale-badge">Stale</span>}</small>
      </Link>)}</div></section>)}</>;
}
