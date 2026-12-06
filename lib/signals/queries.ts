import 'server-only';
import {refreshReadFailed} from '@/lib/refresh/read-state';
import {cache} from 'react';
import {unstable_noStore as noStore} from 'next/cache';
import {requireUser} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {getBaseMarket,readMarketForJob,type PublicMarket} from '@/lib/market/queries';
import {DEFAULT_RULES,validateRules} from '@/lib/rules/policy.mjs';
import {fetchCompletePages} from '@/lib/market/pagination.mjs';
import {watDate} from '@/lib/market/validation.mjs';
import {computeSignal,newsContribution,isValidSignalTag,safeEvidenceUrl,type SignalEvidence,type StockSignal,type SignalArticle,type StoredSignalTag,type SignalSource,type FundamentalRow,type CalendarRow,type PriceHistory} from './policy.mjs';
export type {StockSignal} from './policy.mjs';
type CorrectedTag=StoredSignalTag&{deterministic_tickers?:StoredSignalTag['tickers']|null;deterministic_matched_at?:string|null;reviewed_ticker_additions?:StoredSignalTag['tickers']|null;reviewed_ticker_added_at?:string|null};
function tagAt(tag:CorrectedTag,at:number):StoredSignalTag {
 const base=tag.deterministic_matched_at&&Date.parse(tag.deterministic_matched_at)<=at&&Array.isArray(tag.deterministic_tickers)?tag.deterministic_tickers:tag.tickers;
 const additions=tag.reviewed_ticker_added_at&&Date.parse(tag.reviewed_ticker_added_at)<=at&&Array.isArray(tag.reviewed_ticker_additions)?tag.reviewed_ticker_additions:[];
 return {...tag,tickers:[...(Array.isArray(base)?base:[]),...additions]};
}
export type SignalResult={signals:StockSignal[];unavailable:boolean;market:PublicMarket;houseRevision?:number;signalThresholds?:{minScore:number;minCoverage:number};signalThresholdsSourceId?:string|null};
/** Shared, server-only, request-scoped computation. No imports, model calls,
 * persistence or public cache occurs on a research read. */
export const getSignals=cache(async function getSignals(asOf?:Date):Promise<SignalResult>{
 await requireUser();noStore();
 const now=asOf??new Date();
 return readSignalsForJob(now,await getBaseMarket(now));
});
/** Job-authorized callers use this stored-only core, never a fabricated session. */
export async function readSignalsForJob(now=new Date(),base?:PublicMarket):Promise<SignalResult>{
 const market=base??await readMarketForJob(watDate(now),now);
 const failure:SignalResult={signals:[],unavailable:true,market};
 if(!market.enabled)return failure;
 try{
  const db=adminClient(),today=watDate(now),since=new Date(now.getTime()-7*86400000).toISOString();
  const historySince=new Date(Date.parse(today+'T00:00:00Z')-64*86400000).toISOString().slice(0,10);
  const [calendar,history,articles,sources,fundamentals,house,primary,execution]=await Promise.all([
   fetchCompletePages((start,end)=>db.from('market_calendar').select('calendar_date,is_trading_day',{count:'exact'}).eq('market','NGX').gte('calendar_date',historySince).lte('calendar_date',today).order('calendar_date').range(start,end),{maxRows:66}),
   fetchCompletePages((start,end)=>db.rpc('market_verified_signal_history',{p_from:historySince,p_today:today},{count:'exact'}).order('symbol').order('trade_date').range(start,end),{maxRows:100000}),
   fetchCompletePages((start,end)=>db.from('news_articles').select('id,market,currency,source_id,cluster_id,headline,url,published_at',{count:'exact'}).eq('market','NGX').eq('currency','NGN').gte('published_at',since).lte('published_at',now.toISOString()).order('published_at').order('id').range(start,end),{maxRows:10000}),
   db.from('news_sources').select('id,name,publisher_group,independence_verified,source_type,score_policy_updated_at').order('id'),
   fetchCompletePages((start,end)=>db.from('market_fundamental_snapshots').select('id,market,symbol,currency,pe,dividend_yield,as_of,source_url,created_at',{count:'exact'}).eq('market','NGX').eq('currency','NGN').lte('as_of',today).lte('created_at',now.toISOString()).order('symbol').order('as_of',{ascending:false}).order('created_at',{ascending:false}).order('id').range(start,end),{maxRows:10000}),
   db.from('strategy_rule_versions').select('revision,rules').eq('scope','house').is('user_id',null).lte('created_at',now.toISOString()).order('revision',{ascending:false}).limit(1),
   db.rpc('primary_fundamental_projection',{p_now:now.toISOString()}),
   db.from('paper_execution_policies').select('id,policy').lte('effective_date',today).lte('created_at',now.toISOString()).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1),
  ]);
  if(!calendar||!history||!articles||sources.error||!fundamentals||house.error||execution.error)throw Error('Signal inputs unavailable');
  // Bound URL/filter length and still require complete rows for every batch.
  const tags:StoredSignalTag[]=[];
  for(let offset=0;offset<articles.length;offset+=200){
   const ids=articles.slice(offset,offset+200).map(a=>a.id);
   const batch=await fetchCompletePages((start,end)=>db.from('news_tags').select('id,article_id,created_at,sentiment,impact,horizon,confidence,tickers,deterministic_tickers,deterministic_matched_at,reviewed_ticker_additions,reviewed_ticker_added_at',{count:'exact'}).in('article_id',ids).lte('created_at',now.toISOString()).order('created_at',{ascending:false}).order('id').range(start,end),{maxRows:10000});
   if(!batch)throw Error('Signal analysis unavailable');tags.push(...(batch as CorrectedTag[]).map(tag=>tagAt(tag,now.getTime())));
   if(tags.length>50000)throw Error('Signal analysis bound exceeded');
  }
  // Index once, instead of rescanning every historical/news row for every stock.
  const histories=new Map<string,PriceHistory[]>(),fundamentalRows=new Map<string,FundamentalRow[]>();
  for(const row of history as PriceHistory[]){const group=histories.get(row.symbol)??[];group.push(row);histories.set(row.symbol,group);}
  for(const row of fundamentals as FundamentalRow[]){const group=fundamentalRows.get(row.symbol)??[];group.push(row);fundamentalRows.set(row.symbol,group);}
  // Pick latest globally BEFORE ticker indexing: a newer tag removing a ticker
  // must not resurrect an older ticker association.
  const latest=new Map<string,StoredSignalTag>();
  tags.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id));
  for(const tag of tags)if(!latest.has(tag.article_id))latest.set(tag.article_id,tag);
  const articleMap=new Map((articles as SignalArticle[]).map(a=>[a.id,a]));
  const tickerTags=new Map<string,StoredSignalTag[]>(),tickerArticles=new Map<string,SignalArticle[]>();
  for(const tag of latest.values()){
   const article=articleMap.get(tag.article_id);if(!article)continue;
   for(const ticker of Array.isArray(tag.tickers)?tag.tickers:[]){
    if(!ticker||typeof ticker.symbol!=='string')continue;
    const ts=tickerTags.get(ticker.symbol)??[],as=tickerArticles.get(ticker.symbol)??[];
    ts.push(tag);as.push(article);tickerTags.set(ticker.symbol,ts);tickerArticles.set(ticker.symbol,as);
   }
  }
  const configured=execution.data?.[0]?.policy?.signalThresholds??{minScore:60,minCoverage:80};
  if(typeof configured.minScore!=='number'||typeof configured.minCoverage!=='number'||configured.minScore<0||configured.minScore>100||configured.minCoverage<0||configured.minCoverage>100)throw Error('Signal thresholds unavailable');
  const common={signalThresholds:configured,primaryFundamentals:primary.error?[]:(primary.data??[]),calendar:calendar as CalendarRow[],sources:(sources.data??[]) as SignalSource[],houseRules:house.data?.[0]?validateRules(house.data[0].rules):{...DEFAULT_RULES},houseRevision:house.data?.[0]?.revision??0,now};
  return {signalThresholds:configured,signalThresholdsSourceId:execution.data?.[0]?.id??null,houseRevision:house.data?.[0]?.revision??0,signals:market.prices.map(stock=>computeSignal({...stock,stale:stock.stale||!histories.get(stock.symbol)?.some(row=>row.trade_date===stock.tradeDate&&Number(row.close)===stock.price&&Number(row.volume)===stock.volume)},{...common,history:histories.get(stock.symbol)??[],fundamentals:fundamentalRows.get(stock.symbol)??[],tags:tickerTags.get(stock.symbol)??[],articles:tickerArticles.get(stock.symbol)??[]})),unavailable:false,market};
 }catch{refreshReadFailed(true);console.error('Stored signals unavailable');return failure;}
}
export async function getSignal(symbol:string,asOf?:Date):Promise<StockSignal|null>{
 await requireUser();if(!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol))return null;
 return (await getSignals(asOf)).signals.find(s=>s.symbol===symbol)??null;
}

export type ChartEvidenceResult={evidence:SignalEvidence[];unavailable:boolean};
/** Chart attribution follows the displayed historical range, not the shorter
 * scoring window. All reads are stored-only and independent of signal inputs. */
export async function getChartEvidence(symbol:string,fromDate:string,toDate:string):Promise<ChartEvidenceResult>{
 await requireUser();noStore();
 const failure:ChartEvidenceResult={evidence:[],unavailable:true};
 const validDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
 if(!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)||!validDate(fromDate)||!validDate(toDate)||fromDate>toDate)return failure;
 try{
  const db=adminClient(),now=new Date(),nowMs=now.getTime();
  const exclusiveEnd=new Date(toDate+'T00:00:00Z');exclusiveEnd.setUTCDate(exclusiveEnd.getUTCDate()+1);
  const [articles,sources]=await Promise.all([
   fetchCompletePages((start,end)=>db.from('news_articles').select('id,market,currency,source_id,cluster_id,headline,url,published_at',{count:'exact'}).eq('market','NGX').eq('currency','NGN').gte('published_at',fromDate+'T00:00:00+01:00').lt('published_at',exclusiveEnd.toISOString().slice(0,10)+'T00:00:00+01:00').lte('published_at',now.toISOString()).order('published_at').order('id').range(start,end),{maxRows:10000}),
   fetchCompletePages((start,end)=>db.from('news_sources').select('id,name,publisher_group,independence_verified,source_type',{count:'exact'}).order('id').range(start,end),{maxRows:1000}),
  ]);
  if(!articles||!sources)throw Error('Chart provenance unavailable');
  const tags:StoredSignalTag[]=[];
  for(let offset=0;offset<articles.length;offset+=200){
   const ids=articles.slice(offset,offset+200).map(a=>a.id);
   const batch=await fetchCompletePages((start,end)=>db.from('news_tags').select('id,article_id,created_at,sentiment,impact,horizon,confidence,tickers,deterministic_tickers,deterministic_matched_at,reviewed_ticker_additions,reviewed_ticker_added_at',{count:'exact'}).in('article_id',ids).lte('created_at',now.toISOString()).order('created_at',{ascending:false}).order('id').range(start,end),{maxRows:10000});
   if(!batch)throw Error('Chart analysis unavailable');tags.push(...(batch as CorrectedTag[]).map(tag=>tagAt(tag,nowMs)));
   if(tags.length>50000)throw Error('Chart analysis bound exceeded');
  }
  const latest=new Map<string,StoredSignalTag>();
  tags.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||b.id.localeCompare(a.id));
  for(const tag of tags)if(Date.parse(tag.created_at)<=nowMs&&!latest.has(tag.article_id))latest.set(tag.article_id,tag);
  const knownSources=new Set(sources.map(source=>source.id));
  const displayed=(articles as SignalArticle[]).filter(article=>{
   const published=Date.parse(article.published_at),tag=latest.get(article.id);
   if(!Number.isFinite(published)||published>nowMs||article.market!=='NGX'||article.currency!=='NGN'||!knownSources.has(article.source_id)||!safeEvidenceUrl(article.url)||!tag||!isValidSignalTag(tag))return false;
   const date=watDate(new Date(published));
   return date>=fromDate&&date<=toDate&&tag.tickers.some(t=>t.symbol===symbol);
  });
  // This projection retains old, low-confidence and uncorroborated stories;
  // their separate eligibility/reason fields still explain scoring exclusions.
  return {evidence:newsContribution(symbol,displayed,[...latest.values()],sources as SignalSource[],now).evidence,unavailable:false};
 }catch{refreshReadFailed(true);console.error('Stored chart evidence unavailable');return failure;}
}
