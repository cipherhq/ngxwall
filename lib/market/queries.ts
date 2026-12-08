import 'server-only';
import type {PrimaryFundamental} from '@/lib/fundamentals/projection.mjs';
import {refreshReadFailed} from '@/lib/refresh/read-state';
import { adminClient } from '@/lib/auth/supabase';
import { unstable_noStore as noStore } from 'next/cache';
import { requireUser } from '@/lib/auth/session';
import { isStale, isEodDateReady, watDate } from './validation.mjs';
import { fetchCompletePages } from './pagination.mjs';

// This is the complete allowlisted public projection. Do not add user or
// account fields here. Numeric prices and capitalization are NGN major units;
// volume is shares and changePct is percentage points.
export type PublicPrice = {
  observed?:number|null;
  momentumFrom?:string|null;
  priceWindow?:{five:number|null;min:number;max:number;count:number}|null;
  plan?:import('@/lib/signals/policy.mjs').SignalLevels|null;
  qualifies?:boolean;
  valuation?:number|null;
  symbol: string;
  name: string;
  sector: string | null;
  sectorEvidence?:{date:string;url:string;sha:string;version:string}|null;
  market: string;
  currency: string;
  price: number;
  changePct: number | null;
  volume: number | null;
  marketCap: number | null;
  avgVolume20: number | null;
  momentum20Pct: number | null;
  changePctSource?: 'official' | 'derived' | null;
  movingAverage50?: number | null;
  volumeRatio20?: number | null;
  observedCloseMin?: number | null;
  observedCloseMax?: number | null;
  historyFirst?: string | null;
  historyLast?: string | null;
  historyObserved?: number;
  historyExpected?: number | null;
  historyCalendarKnown?: boolean;
  historyComplete?: boolean;
  primaryFundamental?:PrimaryFundamental|null;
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
export type PublicMarket = { enabled: boolean; prices: PublicPrice[]; latestImportFailed: boolean; signalsUnavailable?:boolean };
const disabled = (): PublicMarket => ({ enabled: false, prices: [], latestImportFailed: false });
function decimal(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : null;
}
function latestCompletedDate(today:string,asOf:Date):string {
  return isEodDateReady(today,asOf) ? today : new Date(new Date(`${today}T00:00:00Z`).getTime()-86400000).toISOString().slice(0,10);
}
function formatClose(date: string): string {
  const d = new Date(`${date}T12:00:00Z`);
  return `Close, ${new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'Africa/Lagos' }).format(d)}`;
}

// Shared market data is served only after an active allowlist check. The
// public_prices flag controls anonymous publication, never private access.
export async function readMarketForJob(today:string,asOf:Date):Promise<PublicMarket> {
  const db=adminClient();
  const since = new Date(`${today}T00:00:00Z`); since.setUTCDate(since.getUTCDate() - 32);
  const summaryDate = latestCompletedDate(today,asOf);
  const [instruments, prices, calendar, verified, importRun] = await Promise.all([
    fetchCompletePages((start,end)=>db.from('market_instruments').select('market,symbol,currency,name,sector,sector_report_date,sector_source_url,sector_source_sha256,sector_mapping_version',{count:'exact'}).eq('market','NGX').order('symbol').range(start,end),{maxRows:2000}),
    fetchCompletePages((start,end)=>db.rpc('market_eod_summary',{p_today:summaryDate},{count:'exact'}).order('symbol').range(start,end),{maxRows:2000}),
    fetchCompletePages((start,end)=>db.from('market_calendar').select('calendar_date,is_trading_day',{count:'exact'}).eq('market','NGX').gte('calendar_date',since.toISOString().slice(0,10)).lte('calendar_date',today).order('calendar_date').range(start,end),{maxRows:40}),
    fetchCompletePages((start,end)=>db.rpc('market_verified_signal_history',{p_from:since.toISOString().slice(0,10),p_today:summaryDate},{count:'exact'}).order('symbol').order('trade_date').range(start,end),{maxRows:100000}),
    db.from('market_import_runs').select('status').eq('market','NGX').order('observed_at',{ascending:false}).limit(1),
  ]);
  if (!instruments || !prices || !calendar || !verified || importRun.error) throw new Error('Market data unavailable');
  type VerifiedRow={symbol:string;trade_date:string;market:string;currency:string;close:unknown;volume:unknown};
  const verifiedRows=verified as VerifiedRow[];
  const sinceDate=since.toISOString().slice(0,10);
  const olderDates=[...new Set((prices as Array<{trade_date:string}>).map(x=>x.trade_date).filter(d=>typeof d==='string'&&d<sinceDate))];
  if(olderDates.length>64)throw new Error('Market verification date bound exceeded');
  // The verified-history RPC permits at most 64 calendar days. For selected
  // older closes, prove each distinct date independently with bounded fan-out.
  for(let offset=0;offset<olderDates.length;offset+=8){
    const batches=await Promise.all(olderDates.slice(offset,offset+8).map(date=>fetchCompletePages((start,end)=>db.rpc('market_verified_signal_history',{p_from:date,p_today:date},{count:'exact'}).order('symbol').order('trade_date').range(start,end),{maxRows:2000})));
    if(batches.some(batch=>!batch))throw new Error('Market verification unavailable');
    for(const batch of batches)verifiedRows.push(...batch as VerifiedRow[]);
  }
  const metadata = new Map(instruments.map(x=>[x.symbol,x]));
  const proof = new Map(verifiedRows.map(x=>[`${x.symbol}:${x.trade_date}`,x]));
  const seen = new Set<string>(); const projected: PublicPrice[] = [];
  const unverifiedSymbols:string[]=[];
  type SummaryRow = {symbol:string; currency:string; trade_date:string; close:unknown; change_pct:unknown; volume:unknown; market_cap:unknown; avg_volume20:unknown; momentum20_pct:unknown; high52:unknown; low52:unknown;change_pct_source?:unknown;moving_average50?:unknown;volume_ratio20?:unknown;observed_close_min?:unknown;observed_close_max?:unknown;history_first?:unknown;history_last?:unknown;history_observed?:unknown;history_expected?:unknown;history_calendar_known?:unknown;history_complete?:unknown};
  for (const row of prices as SummaryRow[]) {
    if (seen.has(row.symbol)) continue;
    const item = metadata.get(row.symbol); const price = decimal(row.close);
    if (!item || item.currency !== 'NGN' || row.currency !== 'NGN' || !price || price <= 0 || !isEodDateReady(row.trade_date,asOf)) continue;
    seen.add(row.symbol);
    const source=proof.get(`${row.symbol}:${row.trade_date}`);
    const verifiedRow=source?.market==='NGX'&&source.currency==='NGN'&&decimal(source.close)===price&&decimal(source.volume)===decimal(row.volume);
    if(!verifiedRow){unverifiedSymbols.push(row.symbol);continue;}
    projected.push({ symbol: item.symbol, name: item.name, sector: item.sector, sectorEvidence:typeof item.sector_report_date==='string'&&typeof item.sector_source_url==='string'&&item.sector_source_url===`https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${item.sector_report_date.slice(8,10)}-${item.sector_report_date.slice(5,7)}-${item.sector_report_date.slice(0,4)}.pdf`&&/^[0-9a-f]{64}$/.test(item.sector_source_sha256)&&item.sector_mapping_version==='ngx-official-sections-v1'?{date:item.sector_report_date,url:item.sector_source_url,sha:item.sector_source_sha256,version:item.sector_mapping_version}:null, market: 'NGX', currency: 'NGN', price,
    changePct: decimal(row.change_pct), volume: decimal(row.volume), marketCap: decimal(row.market_cap),
    avgVolume20: decimal(row.avg_volume20),
    momentum20Pct: decimal(row.momentum20_pct),
    changePctSource: row.change_pct_source==='official'||row.change_pct_source==='derived' ? row.change_pct_source : null,
    movingAverage50: decimal(row.moving_average50), volumeRatio20: decimal(row.volume_ratio20),
    observedCloseMin: decimal(row.observed_close_min), observedCloseMax: decimal(row.observed_close_max),
    historyFirst: typeof row.history_first==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.history_first) ? row.history_first : null,
    historyLast: typeof row.history_last==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.history_last) ? row.history_last : null,
    historyObserved: decimal(row.history_observed)??0, historyExpected: decimal(row.history_expected),
    historyCalendarKnown: row.history_calendar_known===true, historyComplete: row.history_complete===true,
    pe: null, dividendYield: null, high52: decimal(row.high52), low52: decimal(row.low52), score: null, sentiment: null, liquid: null, tradeDate: row.trade_date,
    sourceLabel: 'Source: NGX, end of day', stale: isStale(row.trade_date,today,calendar,asOf), asOfLabel: formatClose(row.trade_date) });
  }
  // Reuse the verified history already read; only an older missing symbol needs
  // a separate, strictly limited one-row lookup.
  const latestProof=new Map<string,VerifiedRow>();
  for(const row of verifiedRows){const previous=latestProof.get(row.symbol);if(!previous||row.trade_date>previous.trade_date)latestProof.set(row.symbol,row);}
  const missing=unverifiedSymbols.filter(symbol=>!latestProof.has(symbol));
  if(missing.length>64)throw new Error('Market history lookup bound exceeded');
  const fallback=new Map<string,{trade_date:string;close:unknown}>();
  for(const symbol of unverifiedSymbols){const row=latestProof.get(symbol);if(row)fallback.set(symbol,row);}
  for(let offset=0;offset<missing.length;offset+=8){
    const symbols=missing.slice(offset,offset+8);
    const histories=await Promise.all(symbols.map(symbol=>fetchCompletePages((start,end)=>db.rpc('market_verified_stock_history',{p_symbol:symbol,p_today:summaryDate},{count:'exact'}).order('trade_date',{ascending:false}).range(start,end),{maxRows:1,pageSize:1,allowPrefix:true})));
    if(histories.some(history=>!history))throw new Error('Market history unavailable');
    for(let i=0;i<symbols.length;i++){const row=histories[i]?.[0] as {trade_date:string;close:unknown}|undefined;if(row)fallback.set(symbols[i],row);}
  }
  for(const symbol of unverifiedSymbols){
    const item=metadata.get(symbol), row=fallback.get(symbol),price=decimal(row?.close);
    if(!item||item.currency!=='NGN'||!row||!price||price<=0||!isEodDateReady(row.trade_date,asOf))continue;
    projected.push({symbol:item.symbol,name:item.name,sector:item.sector,market:'NGX',currency:'NGN',price,
      changePct:null,volume:null,marketCap:null,avgVolume20:null,momentum20Pct:null,pe:null,dividendYield:null,high52:null,low52:null,score:null,sentiment:null,liquid:null,tradeDate:row.trade_date,
      sourceLabel:'Source: NGX, end of day',stale:true,asOfLabel:formatClose(row.trade_date)});
  }
  projected.sort((a,b)=>a.symbol<b.symbol?-1:a.symbol>b.symbol?1:0);
  return {enabled:true,prices:projected,latestImportFailed:importRun.data?.[0]?.status === 'failed'};
}
export async function getBaseMarket(asOf=new Date()):Promise<PublicMarket> {
  await requireUser();
  try {
    noStore();
    return await readMarketForJob(watDate(asOf),asOf);
  } catch { refreshReadFailed(true);return disabled(); }
}

/** Enhance the authenticated base projection with stored deterministic signals.
 * getSignals reads getBaseMarket, never this accessor, so there is no recursion. */
export async function getPublicMarket(asOf?:Date,screener=false):Promise<PublicMarket> {
  await requireUser();
  const {getSignals}=await import('@/lib/signals/queries');
  const result=await getSignals(asOf);
  const bySymbol=new Map(result.signals.map(s=>[s.symbol,s]));
  const windows=new Map<string,PublicPrice['priceWindow']>();
  const date=result.market.prices.map(p=>p.tradeDate).sort().at(-1);
  if(screener&&date){
    const db=adminClient();
    const rows=await fetchCompletePages((start,end)=>db.rpc('screener_close_windows',{p_date:date},{count:'exact'}).order('symbol').range(start,end),{maxRows:2000});
    if(!rows)refreshReadFailed(true);
    for(const row of (rows??[]) as {symbol:string;close5:unknown;low_close:unknown;high_close:unknown;samples:unknown}[]){
      const five=decimal(row.close5),min=decimal(row.low_close),max=decimal(row.high_close),count=decimal(row.samples);
      if(min&&min>0&&max&&max>=min&&count&&Number.isInteger(count)&&count<=60)
        windows.set(row.symbol,{five:five&&five>0?five:null,min,max,count});
    }
  }
  return {...result.market,signalsUnavailable:result.unavailable,prices:result.market.prices.map(price=>{
    const signal=bySymbol.get(price.symbol);
    const points=signal?.components?.find(c=>c.name==='Fundamentals')?.value;
    const screen=screener?{
      avgVolume20:signal?.avgVolume20??price.avgVolume20,momentum20Pct:signal?.momentum20Pct??price.momentum20Pct,
      observed:signal?.historyObservations,momentumFrom:signal?.momentumStartDate,
      priceWindow:price.tradeDate===date&&!price.stale?windows.get(price.symbol):null,
      plan:signal?.levels,qualifies:!!signal&&!signal.stale&&signal.score!==null&&signal.score>=(result.signalThresholds?.minScore??60),
      valuation:points==null||price.stale?null:Math.round(points*100/30)
    }:{};
    return {...price,...screen,primaryFundamental:signal?.primaryFundamental??null,score:signal?.score??null,sentiment:signal?.sentiment??null,liquid:signal?.liquid??null,pe:signal?.pe??null,dividendYield:signal?.dividendYield??null};
  })};
}

export async function getPublicStock(symbol: string,asOf?:Date): Promise<PublicPrice | null> {
  if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)) return null;
  const data = await getPublicMarket(asOf);
  return data.prices.find(price => price.symbol === symbol) ?? null;
}

async function readStockHistory(symbol:string,today:string,asOf:Date):Promise<Array<{tradeDate:string;price:number}>> {
  const db=adminClient();
  const result=await fetchCompletePages((start,end)=>db.rpc('market_verified_stock_history',{p_symbol:symbol,p_today:latestCompletedDate(today,asOf)},{count:'exact'}).order('trade_date',{ascending:false}).range(start,end),{maxRows:260,allowPrefix:true});
  if (!result) throw new Error('Market history unavailable');
  return (result as Array<{trade_date:string;close:unknown}>).flatMap(row=>{
    const price=decimal(row.close);
    return price && price>0 && isEodDateReady(row.trade_date,asOf) ? [{tradeDate:row.trade_date,price}] : [];
  }).reverse();
}
/** EOD history is available only to active allowlisted sessions. */
export async function getPublicStockHistory(symbol:string,asOf=new Date()):Promise<Array<{tradeDate:string;price:number}>> {
  await requireUser();
  if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)) return [];
  try {
    noStore();
    return await readStockHistory(symbol,watDate(asOf),asOf);
  } catch { refreshReadFailed(true);return []; }
}
