import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { unstable_cache, unstable_noStore as noStore } from 'next/cache';
import { isStale, watDate, averagePriorVolume20, momentumPrior20 } from './validation.mjs';
import { fetchCompletePages } from './pagination.mjs';

// This is the complete allowlisted public projection. Do not add user or
// account fields here. Numeric prices and capitalization are NGN major units;
// volume is shares and changePct is percentage points.
export type PublicPrice = {
  symbol: string;
  name: string;
  sector: string | null;
  market: string;
  currency: string;
  price: number;
  changePct: number | null;
  volume: number | null;
  marketCap: number | null;
  avgVolume20: number | null;
  momentum20Pct: number | null;
  pe: number | null;
  dividendYield: number | null;
  high52: number | null;
  low52: number | null;
  score: number | null;
  sentiment: 'positive' | 'neutral' | 'negative' | null;
  liquid: boolean | null;
  tradeDate: string;
  sourceLabel: 'Source: NGX, end of day';
  stale: boolean;
  asOfLabel: string;
};
export type PublicMarket = { enabled: boolean; prices: PublicPrice[]; latestImportFailed: boolean };
const disabled = (): PublicMarket => ({ enabled: false, prices: [], latestImportFailed: false });
function decimal(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : null;
}
function formatClose(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `Close, ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'Africa/Lagos' }).format(d)}`;
}

// Only shared data enters the cache. No user identity, cookies or request
// headers participate. The verified WAT date is part of every cache key.
async function publicFlagsEnabled(db:ReturnType<typeof adminClient>):Promise<boolean> {
  noStore();
  const flags=await db.from('market_feature_flags').select('name,enabled').in('name',['public_prices','source_rights_verified']);
  return !flags.error && ['public_prices','source_rights_verified'].every(name=>flags.data?.some(flag=>flag.name===name && flag.enabled===true));
}
async function readMarket(today:string):Promise<PublicMarket> {
  const db=adminClient();
  const since = new Date(`${today}T00:00:00Z`); since.setUTCDate(since.getUTCDate() - 32);
  const [instruments, prices, calendar, importRun] = await Promise.all([
    fetchCompletePages((start,end)=>db.from('market_instruments').select('market,symbol,currency,name,sector',{count:'exact'}).eq('market','NGX').order('symbol').range(start,end),{maxRows:2000}),
    fetchCompletePages((start,end)=>db.from('market_eod_prices').select('market,symbol,currency,trade_date,close,change_pct,volume,market_cap',{count:'exact'}).eq('market','NGX').lte('trade_date',today).order('trade_date',{ascending:false}).order('symbol').range(start,end),{maxRows:40000}),
    fetchCompletePages((start,end)=>db.from('market_calendar').select('calendar_date,is_trading_day',{count:'exact'}).eq('market','NGX').gte('calendar_date',since.toISOString().slice(0,10)).lte('calendar_date',today).order('calendar_date').range(start,end),{maxRows:40}),
    db.from('market_import_runs').select('status').eq('market','NGX').order('observed_at',{ascending:false}).limit(1),
  ]);
  if (!instruments || !prices || !calendar || importRun.error) throw new Error('Market data unavailable');
  const metadata = new Map(instruments.map(x=>[x.symbol,x]));
  const seen = new Set<string>(); const projected: PublicPrice[] = [];
  for (const row of prices) {
    if (seen.has(row.symbol)) continue;
    const item = metadata.get(row.symbol); const price = decimal(row.close);
    if (!item || item.currency !== 'NGN' || row.currency !== 'NGN' || !price || price <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(row.trade_date)) continue;
    seen.add(row.symbol);
    projected.push({ symbol: item.symbol, name: item.name, sector: item.sector, market: 'NGX', currency: 'NGN', price,
    changePct: decimal(row.change_pct), volume: decimal(row.volume), marketCap: decimal(row.market_cap),
    avgVolume20: averagePriorVolume20(row.trade_date, calendar, prices.filter(p=>p.symbol === row.symbol)),
    momentum20Pct: momentumPrior20(row.trade_date, price, calendar, prices.filter(p=>p.symbol === row.symbol)),
    pe: null, dividendYield: null, high52: null, low52: null, score: null, sentiment: null, liquid: null, tradeDate: row.trade_date,
    sourceLabel: 'Source: NGX, end of day', stale: isStale(row.trade_date,today,calendar), asOfLabel: formatClose(row.trade_date) });
  }
  return {enabled:true,prices:projected,latestImportFailed:importRun.data?.[0]?.status === 'failed'};
}
const cachedMarket=unstable_cache(readMarket,['market-public-eod-v1'],{tags:['market-public'],revalidate:3600});

/** Fetch the live kill switches both before and after the cached read. A
 * disabled/missing switch or any lookup failure never returns cached prices. */
export async function getPublicMarket():Promise<PublicMarket> {
  try {
    const db=adminClient();
    if (!await publicFlagsEnabled(db)) return disabled();
    const value=await cachedMarket(watDate());
    return await publicFlagsEnabled(db) ? value : disabled();
  } catch { return disabled(); }
}

export async function getPublicStock(symbol: string): Promise<PublicPrice | null> {
  if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)) return null;
  const data = await getPublicMarket();
  return data.prices.find(price => price.symbol === symbol) ?? null;
}

async function readStockHistory(symbol:string,today:string):Promise<Array<{tradeDate:string;price:number}>> {
  const db=adminClient();
  const result=await fetchCompletePages((start,end)=>db.from('market_eod_prices').select('trade_date,close',{count:'exact'}).eq('market','NGX').eq('currency','NGN').eq('symbol',symbol).lte('trade_date',today).order('trade_date',{ascending:false}).range(start,end),{maxRows:260,allowPrefix:true});
  if (!result) throw new Error('Market history unavailable');
  return result.flatMap(row=>{
    const price=decimal(row.close);
    return price && price>0 && /^\d{4}-\d{2}-\d{2}$/.test(row.trade_date) ? [{tradeDate:row.trade_date,price}] : [];
  }).reverse();
}
const cachedHistory=unstable_cache(readStockHistory,['market-public-history-v1'],{tags:['market-public'],revalidate:3600});

/** EOD-only history, live-checked against the same public kill switches. */
export async function getPublicStockHistory(symbol:string):Promise<Array<{tradeDate:string;price:number}>> {
  if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)) return [];
  try {
    const db=adminClient();
    if (!await publicFlagsEnabled(db)) return [];
    const value=await cachedHistory(symbol,watDate());
    return await publicFlagsEnabled(db) ? value : [];
  } catch { return []; }
}
