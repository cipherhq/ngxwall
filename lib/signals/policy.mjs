import {projectPrimaryFundamental} from '../fundamentals/projection.mjs';
import {isStale,watDate} from '../market/validation.mjs';

export const SIGNAL_POLICY_VERSION='signals-v3-2026-12-02';
export const MACRO_MAP=Object.freeze([
 {theme:'Higher rates',positive:'Verified banks',negative:'Verified leveraged borrowers',active:false},
 {theme:'Weaker naira',positive:'Verified exporters',negative:'Verified importers and FX-debt issuers',active:false},
 {theme:'Higher oil',positive:'Verified upstream producers',negative:'Verified fuel users',active:false},
 {theme:'Improved harvest',positive:'Verified agriculture producers',negative:'Verified food-input costs',active:false},
 {theme:'Higher NCC tariffs',positive:'Verified telecom revenue',negative:'Verified telecom users and costs',active:false},
]);
export const MACRO_IMPACT_MAP=MACRO_MAP;
const DAY=86400000;
// Use observed verified rows inside the last 20 calendar trading sessions.
// A missing calendar or fewer than 15 complete price/volume pairs fails closed.
function observedPriorWindow(tradeDate,calendar,rows){
 const dates=new Map(calendar.map(x=>[x.calendar_date,x.is_trading_day]));
 const prices=new Map(rows.map(x=>[x.trade_date,x]));
 const cursor=new Date(tradeDate+'T00:00:00Z');const observed=[];let sessions=0;
 for(let i=0;i<32&&sessions<20;i++){
  cursor.setUTCDate(cursor.getUTCDate()-1);const d=cursor.toISOString().slice(0,10),trading=dates.get(d);
  if(typeof trading!=='boolean')return null;if(!trading)continue;sessions++;
  const row=prices.get(d),close=number(row?.close),volume=number(row?.volume);
  if(close!==null&&close>0&&volume!==null&&Number.isSafeInteger(volume)&&volume>=0&&/^\d{1,12}(?:\.\d{1,4})?$/.test(String(row.close)))observed.push({date:d,close,closeText:String(row.close),volume});
 }
 if(sessions!==20||observed.length<15)return null;
 let total=0n,volume=0;for(const row of observed){const [w,f='']=row.closeText.split('.');total+=(BigInt(w)*10000n+BigInt(f.padEnd(4,'0')))*BigInt(row.volume);volume+=row.volume;}
 if(!Number.isSafeInteger(volume))return null;const scaled=total/BigInt(observed.length);if(scaled>BigInt(Number.MAX_SAFE_INTEGER))return null;
 return {count:observed.length,oldest:observed.at(-1),avgVolume:volume/observed.length,avgValue:Number(scaled)/10000,history:observed.map(row=>({date:row.date,close:row.close,volume:row.volume}))};
}
const clamp=n=>Math.max(0,Math.min(1,n));
const number=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))&&Math.abs(Number(v))<=Number.MAX_SAFE_INTEGER?Number(v):null;
const validDate=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
export function safeEvidenceUrl(value){
 if(typeof value!=='string'||value.length>2048||/[\s\x00-\x1f\x7f]/.test(value))return null;
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null;}catch{return null;}
}
/** Exactly twenty prior verified sessions; unknown calendar or any input is missing.
 * The returned decimal is floored to 4 places so downstream sizing never rounds up. */
export function averageDailyValue20(tradeDate,calendar,rows){
 if(!validDate(tradeDate)||!Array.isArray(calendar)||!Array.isArray(rows))return null;
 const days=new Map(calendar.map(d=>[d.calendar_date,d.is_trading_day]));
 const prices=new Map(rows.map(p=>[p.trade_date,p]));
 const cursor=new Date(tradeDate+'T00:00:00Z');let count=0,total=0n;
 for(let i=0;i<32&&count<20;i++){
  cursor.setUTCDate(cursor.getUTCDate()-1);const date=cursor.toISOString().slice(0,10),trading=days.get(date);
  if(typeof trading!=='boolean')return null;
  if(!trading)continue;
  const row=prices.get(date),close=row?.close,volume=number(row?.volume);
  if(close===null||close===undefined||!/^\d{1,12}(?:\.\d{1,4})?$/.test(String(close))||!(Number(close)>0)||volume===null||!Number.isSafeInteger(volume)||volume<0)return null;
  const [whole,fraction='']=String(close).split('.');
  total+=(BigInt(whole)*10000n+BigInt(fraction.padEnd(4,'0')))*BigInt(volume);count++;
 }
 if(count!==20)return null;
 const scaled=total/20n;if(scaled>BigInt(Number.MAX_SAFE_INTEGER))return null;
 return Number(scaled)/10000;
}
export function latestFundamental(symbol,snapshots,now=new Date()){
 const today=watDate(now),nowMs=now.getTime();
 const rows=snapshots.filter(x=>x.symbol===symbol&&x.market==='NGX'&&x.currency==='NGN'&&validDate(x.as_of)&&x.as_of<=today&&instant(x.created_at)<=nowMs);
 rows.sort((a,b)=>b.as_of.localeCompare(a.as_of)||instant(b.created_at)-instant(a.created_at)||String(b.id).localeCompare(String(a.id)));
 const row=rows[0];if(!row)return null;
 const pe=number(row.pe),yieldPct=number(row.dividend_yield),url=safeEvidenceUrl(row.source_url);
 if(pe===null||pe<=0||yieldPct===null||yieldPct<0||yieldPct>1000||pe>1000000||!url||(Date.parse(today+'T00:00:00Z')-Date.parse(row.as_of+'T00:00:00Z'))/DAY>180)return null;
 return {pe,dividendYield:yieldPct,asOf:row.as_of,sourceUrl:url,originalSourceUrl:row.source_url,recordedAt:row.created_at,id:row.id};
}
function latestTags(tags,nowMs){
 const sorted=tags.filter(t=>instant(t.created_at)<=nowMs).sort((a,b)=>instant(b.created_at)-instant(a.created_at)||String(b.id).localeCompare(String(a.id)));
 const map=new Map();for(const t of sorted)if(!map.has(t.article_id))map.set(t.article_id,t);return map;
}
export function isValidSignalTag(t){
 return t&&Number.isFinite(number(t.sentiment))&&Math.abs(Number(t.sentiment))<=1&&Number.isInteger(t.impact)&&t.impact>=1&&t.impact<=5&&Number.isInteger(t.horizon)&&t.horizon>=0&&t.horizon<=365&&Number.isFinite(number(t.confidence))&&Number(t.confidence)>=0&&Number(t.confidence)<=1&&Array.isArray(t.tickers)&&t.tickers.length<=12&&t.tickers.every(x=>x&&typeof x.symbol==='string'&&['up','down','neutral'].includes(x.direction))&&new Set(t.tickers.map(x=>x.symbol)).size===t.tickers.length;
}
export function newsContribution(symbol,articles,tags,sources,now=new Date()){
 const nowMs=now.getTime(),today=watDate(now),sourceMap=new Map(sources.map(s=>[s.id,s])),tagMap=latestTags(tags,nowMs),clusters=new Map();
 const evidence=[];
 for(const a of articles){
  if((a.market!==undefined&&a.market!=='NGX')||(a.currency!==undefined&&a.currency!=='NGN'))continue;
  const tag=tagMap.get(a.id),ticker=Array.isArray(tag?.tickers)?tag.tickers.find(t=>t&&t.symbol===symbol):null;
  if(!ticker)continue;
  const source=sourceMap.get(a.source_id),published=instant(a.published_at),url=safeEvidenceUrl(a.url);
  let reason='Qualified ticker evidence';
  if(!source||source.independence_verified!==true||typeof source.publisher_group!=='string'||!source.publisher_group.trim()||(source.score_policy_updated_at!==undefined&&(!Number.isFinite(instant(source.score_policy_updated_at))||instant(source.score_policy_updated_at)>nowMs)))reason='Publisher independence is unverified.';
  else if(!url)reason='Source link is unavailable.';
  else if(!isValidSignalTag(tag))reason='Stored analysis is invalid.';
  else if(!Number.isFinite(published)||published>nowMs||published<nowMs-7*DAY)reason='Outside the seven-day evidence window.';
  else if(Number(tag.confidence)<0.5)reason='Analysis confidence is below 0.5.';
  else if(tag.horizon===0?watDate(new Date(published))!==today:nowMs>published+tag.horizon*DAY)reason='Analysis horizon has expired.';
  const item={articleId:a.id,tagId:tag.id,clusterId:a.cluster_id,sourceId:a.source_id,headline:a.headline,publisher:source?.name??'Unknown publisher',url:url??'',originalUrl:a.url,publishedAt:a.published_at,taggedAt:tag.created_at,direction:ticker.direction,eligible:false,reason,sourceType:source?.source_type??'unknown',publisherGroup:source?.publisher_group??'',independenceVerified:source?.independence_verified===true,sourcePolicyUpdatedAt:source?.score_policy_updated_at,sentiment:Number(tag.sentiment),confidence:Number(tag.confidence),impact:tag.impact,horizon:tag.horizon,value:isValidSignalTag(tag)?({up:1,down:-1,neutral:0}[ticker.direction])*Math.abs(Number(tag.sentiment))*Number(tag.confidence)*tag.impact/5:0};
  evidence.push(item);const list=clusters.get(a.cluster_id)??[];list.push(item);clusters.set(a.cluster_id,list);
 }
 const values=[];
 for(const members of clusters.values()){
  const filing=members.some(e=>e.reason==='Qualified ticker evidence'&&e.sourceType==='filing');
  for(const e of members)if(e.reason==='Qualified ticker evidence'&&e.sourceType==='social'&&!filing)e.reason='Social evidence needs a verified ticker-matched official filing.';
  const qualified=members.filter(e=>e.reason==='Qualified ticker evidence').sort((a,b)=>instant(b.taggedAt)-instant(a.taggedAt)||b.articleId.localeCompare(a.articleId));
  const groups=new Map();for(const e of qualified)if(!groups.has(e.publisherGroup))groups.set(e.publisherGroup,e);
  if(groups.size<2){for(const e of qualified)e.reason='Two independent ticker-matched sources are needed.';continue;}
  for(const e of qualified){if(groups.get(e.publisherGroup)===e){e.eligible=true;e.reason='Corroborated by at least two independent ticker-matched sources.';}else e.reason='Duplicate publisher group; counted once.';}
  values.push([...groups.values()].reduce((sum,e)=>sum+e.value,0)/groups.size);
 }
 evidence.sort((a,b)=>instant(b.publishedAt)-instant(a.publishedAt)||a.articleId.localeCompare(b.articleId));
 const mean=values.length?values.reduce((s,n)=>s+n,0)/values.length:null;
 return {normalized:mean===null?null:(1+mean)/2,sentiment:mean===null?null:mean>0.1?'positive':mean< -0.1?'negative':'neutral',evidence: evidence.map(e=>({articleId:e.articleId,tagId:e.tagId,clusterId:e.clusterId,sourceId:e.sourceId,headline:e.headline,publisher:e.publisher,url:e.url,originalUrl:e.originalUrl,publishedAt:e.publishedAt,taggedAt:e.taggedAt,direction:e.direction,eligible:e.eligible,reason:e.reason,sourceType:e.sourceType,publisherGroup:e.publisherGroup,independenceVerified:e.independenceVerified,sourcePolicyUpdatedAt:e.sourcePolicyUpdatedAt,sentiment:e.sentiment,confidence:e.confidence,impact:e.impact,horizon:e.horizon})),eligibleClusters:values.length};
}
function levelsFor(price,rules,revision){
 if(!rules||rules.pauseNewTrades||![rules.stopPct,rules.target1Pct,rules.target2Pct].every(x=>Number.isFinite(x))||rules.stopPct<8||rules.stopPct>10||rules.target1Pct<=0||rules.target2Pct<=rules.target1Pct)return null;
 const scaled=Math.round(price*10000),base=BigInt(scaled);
 if(!Number.isSafeInteger(scaled)||scaled<=0)return null;
 const amount=pct=>{if(!/^\d+(?:\.\d{1,2})?$/.test(String(pct)))return null;const [w,f='']=String(pct).split('.');return BigInt(w)*100n+BigInt(f.padEnd(2,'0'));};
 const stop=amount(rules.stopPct),t1=amount(rules.target1Pct),t2=amount(rules.target2Pct);if(stop===null||t1===null||t2===null)return null;
 return {entry:Number(base)/10000,stop:Number(base*(10000n-stop)/10000n)/10000,target1:Number(base*(10000n+t1)/10000n)/10000,target2:Number(base*(10000n+t2)/10000n)/10000,rulesRevision:revision};
}
export function computeSignal(stock,{calendar=[],history=[],articles=[],tags=[],sources=[],fundamentals=[],primaryFundamentals=[],houseRules,houseRevision=0,signalThresholds={minScore:60,minCoverage:80},now=new Date()}={}){
 const nowMs=now.getTime(),today=watDate(now),price=number(stock.price),supported=stock.market==='NGX'&&stock.currency==='NGN';
 const fresh=supported&&price!==null&&price>0&&validDate(stock.tradeDate)&&stock.tradeDate<=today&&!stock.stale&&calendar.some(d=>d.calendar_date===stock.tradeDate&&d.is_trading_day===true)&&!isStale(stock.tradeDate,today,calendar,now);
 const rows=history.filter(p=>p.symbol===stock.symbol&&p.market==='NGX'&&p.currency==='NGN'&&validDate(p.trade_date)&&p.trade_date<=stock.tradeDate);
 const observed=fresh?observedPriorWindow(stock.tradeDate,calendar,rows):null;
 const momentum=observed?((price-observed.oldest.close)/observed.oldest.close)*100:null;
 const avgVolume=observed?observed.avgVolume:null;
 const avgDailyValue=observed?observed.avgValue:null;
 const volume=number(stock.volume),ratio=volume!==null&&volume>=0&&avgVolume!==null&&avgVolume>0?volume/avgVolume:null;
 const primaryFundamental=projectPrimaryFundamental(stock,primaryFundamentals,now);
 const imported=primaryFundamental?.complete?{pe:primaryFundamental.pe,dividendYield:primaryFundamental.dividendYield,asOf:primaryFundamental.priceDate,sourceUrl:primaryFundamental.sourceUrl,originalSourceUrl:primaryFundamental.sourceUrl,recordedAt:primaryFundamental.acceptedAt,id:primaryFundamental.identityDigest,provenance:'agent_primary_review'}:null;
 const fundamental=imported??latestFundamental(stock.symbol,fundamentals,now);
 const news=newsContribution(stock.symbol,articles,tags,sources,now);
 const components=[
  {name:'News sentiment',max:10,value:news.normalized===null?null:news.normalized*10,reason:news.normalized===null?'Two independent sources are needed before news affects this score.':'Mean corroborated direction × sentiment magnitude × confidence × impact; neutral = 5/10.'},
  {name:'Momentum',max:37.5,value:momentum===null?null:clamp((momentum+20)/40)*37.5,reason:momentum===null?'At least 15 complete observed sessions in the prior 20-session closing history are needed.':`Return from ${observed.oldest.date}; ${observed.count} observed of 20 prior sessions, normalized from −20% to +20%.`},
  {name:'Fundamentals',max:30,value:fundamental===null?null:(clamp((30-fundamental.pe)/25)+clamp(fundamental.dividendYield/10))*15,reason:fundamental===null?'Coherent fresh P/E and complete dividend yield are needed.':imported?'Equal positive-earnings valuation and dividend-yield heuristics; independently reviewed primary evidence.':'Equal positive-earnings valuation and dividend-yield heuristics; owner assertion, not independently verified.'},
  {name:'Volume',max:15,value:ratio===null?null:clamp(ratio/2)*15,reason:ratio===null?'Positive average volume over at least 15 observed prior sessions is needed.':`Current volume / mean of ${observed.count} observed prior sessions, capped at 2×.`},
  {name:'Liquidity',max:7.5,value:avgDailyValue===null?null:clamp(avgDailyValue/100000000)*7.5,reason:avgDailyValue===null?'At least 15 complete observed prior sessions are needed.':`Mean close × volume across ${observed.count} observed prior sessions; ₦100M gives 7.5/7.5.`},
 ];
 const base=components.slice(1);
 const required=[base[0],base[2],base[3]];
 const coverage=Math.round(required.filter(c=>c.value!==null).reduce((sum,c)=>sum+c.max,0)/60*100);
 const available=base.filter(c=>c.value!==null),availableWeight=available.reduce((sum,c)=>sum+c.max,0);
 const score=fresh&&required.every(c=>c.value!==null)&&coverage>=signalThresholds.minCoverage&&Number.isFinite(nowMs)&&availableWeight>0?Math.round(Math.min(100,available.reduce((sum,c)=>sum+c.value,0)/availableWeight*100+(news.normalized===null?0:news.normalized*10))):null;
 const liquid=avgDailyValue===null||volume===null?null:avgDailyValue>=10000000&&volume>0;
 const checklist=[
  {label:'Fresh end-of-day price',status:fresh?'pass':'fail',detail:fresh?stock.tradeDate:'Price is missing, stale, invalid or unsupported.'},
  {label:`Score at least ${signalThresholds.minScore}`,status:score===null?'unknown':score>=signalThresholds.minScore?'pass':'fail',detail:score===null?`At least ${signalThresholds.minCoverage}% of non-news data is required.`:`${score}/100`},
  {label:'Two independent ticker-matched sources',status:news.eligibleClusters>0?'pass':'unknown',detail:`${news.eligibleClusters} eligible event clusters`},
  {label:'Liquidity and positive current volume',status:liquid===null?'unknown':liquid?'pass':'fail',detail:avgDailyValue===null?'At least 15 observed prior sessions are needed.':`₦${avgDailyValue.toLocaleString('en-US')} average daily traded value`},
  {label:'House pause switch',status:houseRules?houseRules.pauseNewTrades?'fail':'pass':'unknown',detail:houseRules?.pauseNewTrades?'New research levels paused.':'House rules must be available.'},
  {label:'Portfolio-dependent limits',status:'unknown',detail:'Private account state is needed; fees and execution remain Stage 5.'},
 ];
 const eligible=[checklist[0],checklist[1],checklist[3],checklist[4]].every(c=>c.status==='pass');
 const levels=eligible?levelsFor(price,houseRules,houseRevision):null;
 const reasons=[...(!fresh?['Price is missing, stale, invalid or unsupported.']:[]),...components.filter(c=>c.value===null).map(c=>c.reason),...(houseRules?.pauseNewTrades?['House rules pause new research levels.']:[])];
 return {symbol:stock.symbol,name:stock.name,sector:stock.sector,sectorEvidence:stock.sectorEvidence??null,market:stock.market,currency:stock.currency,price,volume,tradeDate:stock.tradeDate,stale:!fresh,score,coverage,components,evidence:news.evidence,levels,checklist,policyVersion:SIGNAL_POLICY_VERSION,asOf:now.toISOString(),reasons,avgDailyValue,avgVolume20:avgVolume,momentum20Pct:momentum,historyObservations:observed?.count??null,momentumStartDate:observed?.oldest.date??null,historyProof:observed?.history??null,liquid,sentiment:fresh?news.sentiment:null,pe:fundamental?.pe??null,dividendYield:fundamental?.dividendYield??null,fundamental,primaryFundamental};
}
export function rankIdeas(signals){return signals.filter(s=>s.levels!==null&&s.score!==null).sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol)).slice(0,5);}
