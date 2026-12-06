import 'server-only';
import {createHash} from 'node:crypto';
import {requireOwner} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {emitAlert} from '@/lib/alerts';
import {readSharedReportPositionsForJob} from '@/lib/paper/report-input';
import {readSignalsForJob} from '@/lib/signals/queries';
import {fetchCompletePages} from '@/lib/market/pagination.mjs';
import {safeEvidenceUrl} from '@/lib/signals/policy.mjs';
import {watDate} from '@/lib/market/validation.mjs';
import {reportConfig,costMicro,MAX_REPORT_OUTPUT_TOKENS,PRICING_VERSION} from '@/lib/llm/policy.mjs';
import {anthropicProvider,openaiProvider,providerFailureReason,countReportInput} from '@/lib/llm/providers';
import {fingerprint,material,reportSlot,reportDueThrough,type ReportSnapshot,type ReportSource,type ReportRejection} from './policy.mjs';
import {makeGroundedReportPrompt,validateGroundedReportSelection,type GroundedBatchSelection} from './grounded-report.mjs';
export type ForecastRun={status:'skipped'|'unavailable'|'paused'|'reported'|'invalid'|'unverified'|'uncertain';count:number};
// Only known database messages cross into the owner-visible status page.
const RESERVATION_FAILURES=new Set(['Duplicate signals','Duplicate sources','Incomplete action evidence','Incomplete buy signal','Invalid action eligibility','Invalid data-gap projection','Invalid frozen level shape','Invalid frozen numerical facts','Invalid known universe','Invalid mover bounds','Invalid report identity','Invalid shared position context','Invalid signal metadata','Invalid signal shape','Invalid signal thresholds','Invalid snapshot bounds','Invalid snapshot metadata','Invalid snapshot','Invalid stored source','Missing shared position context','Report reservation exceeds bounded budget','Stale house revision','Stale snapshot','Unknown house revision','Unknown signal evidence','Unsupported action','Unsupported frozen numerical level','Unverified frozen price change','Unverified frozen price','Unverified mover','Unverified signal score','Unverified signal news evidence','Unverified signal price facts','Unverified signal fundamental']);
function reservationFailureReason(error:unknown){const message=error&&typeof error==='object'&&'message'in error?error.message:null;return typeof message==='string'&&RESERVATION_FAILURES.has(message)?message:'database_error';}
/** Only the CRON_SECRET-protected internal route may invoke scheduled mode.
 * Manual identity is re-derived here; reads never invoke this runner. */
export async function runForecastJob(trigger:'manual'|'scheduled'='scheduled',requestDeadlineAt=Date.now()+55000):Promise<ForecastRun>{
 const deadlineAt=Math.min(requestDeadlineAt,Date.now()+55000);
 if(trigger==='manual')await requireOwner();
 const db=adminClient(),now=new Date();let reservation:string|null=null,trustedUsage=false;
 const status=async(reason:string)=>{const r=await db.rpc('forecast_record_status',{p_reason:reason});if(r.error)throw Error('Forecast status unavailable');};
 const failureAlert=async()=>{try{if(!await emitAlert({kind:'job_failed',detail:'Forecast processing failed. Stored inputs, reservations or publication could not be verified.'}))console.error('Forecast job failure alert unavailable');}catch{console.error('Forecast job failure alert unavailable');}};
 try{
 const safety=await db.rpc('llm_expire_uncertain');if(safety.error)throw Error('Usage fence unavailable');if(safety.data){await status('Report and tagging jobs are paused by daily accounting or independent safety safeguards.');return {status:'paused',count:0};}
 const calendar=await db.from('market_calendar').select('calendar_date,is_trading_day').eq('market','NGX').eq('calendar_date',watDate(now));if(calendar.error)throw Error('Calendar unavailable');
 const slot=trigger==='manual'?`${watDate(now)}:manual:${Math.floor(now.getTime()/900000)}`:reportSlot(now,calendar.data??[]);if(!slot)return {status:'skipped',count:0};
 const setup=reportConfig(process.env,now);if(!setup){await status('Report model configuration or verified pricing is unavailable.');return {status:'unavailable',count:0};}
 const dueThrough=reportDueThrough(now);if(!dueThrough)throw Error('Report cutoff unavailable');
 const [signals,articles,sources,previous,positions,house,verified,due]=await Promise.all([
 readSignalsForJob(now),
 fetchCompletePages((a,b)=>db.from('news_articles').select('id,headline,url,source_id,published_at',{count:'exact'}).eq('market','NGX').eq('currency','NGN').gte('published_at',new Date(now.getTime()-24*60*60*1000).toISOString()).lte('published_at',now.toISOString()).order('published_at',{ascending:false}).order('id').range(a,b),{maxRows:10000}),
 db.from('news_sources').select('id,name'),
 db.from('forecast_reports').select('snapshot').order('created_at',{ascending:false}).limit(1),
 readSharedReportPositionsForJob(),
 db.from('strategy_rule_versions').select('revision').eq('scope','house').is('user_id',null).lte('created_at',now.toISOString()).order('revision',{ascending:false}).limit(1),
 db.from('market_verified_sessions').select('trade_date,source_url,verified_at').lte('trade_date',watDate(now)).lte('verified_at',now.toISOString()).order('trade_date',{ascending:false}).limit(1),
 db.from('market_calendar').select('calendar_date').eq('market','NGX').eq('is_trading_day',true).lte('calendar_date',dueThrough).order('calendar_date',{ascending:false}).limit(1),
 ]);
 if(!articles||sources.error||previous.error||house.error||verified.error||due.error||!due.data?.[0]?.calendar_date)throw Error('Report evidence unavailable');
 // The view is lifetime-wide. Restrict every complete page/count to the bounded
 // selected article IDs, so historical tags cannot exhaust this report's bound.
 const tags:Array<{article_id:string;summary:string;impact:number}>=[];
 for(let offset=0;offset<articles.length;offset+=200){
  const articleIds=articles.slice(offset,offset+200).map(a=>a.id);
  const batch=await fetchCompletePages((a,b)=>db.from('news_latest_tags').select('article_id,summary,impact',{count:'exact'}).in('article_id',articleIds).lte('created_at',now.toISOString()).order('article_id').range(a,b),{maxRows:200});
  if(!batch)throw Error('Report analysis unavailable');tags.push(...batch);
 }

 const byArticle=new Map(tags.map(t=>[t.article_id,t])),bySource=new Map((sources.data??[]).map(s=>[s.id,s.name]));
 const session=verified.data?.[0];
 const priceSource:ReportSource|null=session?{id:`ngx-eod:${session.trade_date}`,headline:`NGX daily summary ${session.trade_date}`,summary:'Verified NGX end-of-day closing prices and trading volume.',url:session.source_url,sourceName:'Nigerian Exchange',publishedAt:session.verified_at,impact:1}:null;
 // Validate the original URL but retain its exact stored identity. WHATWG URL
 // normalization can otherwise remove :443 and break independent DB checks.
 const newsEvidence:ReportSource[]=articles.flatMap(a=>{const t=byArticle.get(a.id),url=safeEvidenceUrl(a.url),sourceName=bySource.get(a.source_id);return t&&Number.isInteger(t.impact)&&t.impact>=1&&url&&sourceName?[{id:a.id,headline:a.headline,summary:t.summary,url:a.url,sourceName,publishedAt:a.published_at,impact:t.impact}]:[];}).slice(0,priceSource?23:24);
 const evidence=[...newsEvidence,...(priceSource?[priceSource]:[])].sort((a,b)=>a.id.localeCompare(b.id));
 const ids=new Set(evidence.map(e=>e.id));
 const priceBySymbol=new Map(signals.market.prices.map(p=>[p.symbol,p]));
 const scored=[...signals.signals].sort((a,b)=>(b.score??-1)-(a.score??-1)||a.symbol.localeCompare(b.symbol));
 // Keep holdings in the bounded snapshot before filling remaining slots with
 // ranked ideas; otherwise a low-scoring holding can lose its exit context.
 const heldSymbols=new Set(positions.map(p=>p.symbol));
 const selected=[...scored.filter(s=>heldSymbols.has(s.symbol)),...scored.filter(s=>!heldSymbols.has(s.symbol))].slice(0,20);
 const selectedSymbols=new Set(selected.map(s=>s.symbol));
 const movers=signals.market.prices.filter(p=>!p.stale&&p.tradeDate===verified.data?.[0]?.trade_date&&p.tradeDate===due.data[0].calendar_date&&p.changePctSource==='official'&&p.changePct!==null).sort((a,b)=>Math.abs(b.changePct??0)-Math.abs(a.changePct??0)||a.symbol.localeCompare(b.symbol)).slice(0,10).map(p=>({symbol:p.symbol,tradeDate:p.tradeDate,price:p.price,changePct:p.changePct}));
 const snapshot:ReportSnapshot={reportPolicy:'grounded-report-v2',signalThresholds:{...(signals.signalThresholds??{minScore:60,minCoverage:80}),sourceId:signals.signalThresholdsSourceId??null},cutoff:now.toISOString(),sources:evidence,movers,signals:selected.map(s=>{
 const freshQuote=s.stale===false&&s.tradeDate===session?.trade_date&&s.tradeDate===due.data[0].calendar_date;
 const signalEvidence=[...(freshQuote&&priceSource?[priceSource.id]:[]),...s.evidence.filter(e=>e.eligible&&ids.has(e.articleId)).map(e=>e.articleId)].sort();
 const priceParts=['Momentum','Volume','Liquidity'].map(name=>s.components?.find(c=>c.name===name)?.value);
 const completePriceParts=priceParts.every((v):v is number=>typeof v==='number'&&Number.isFinite(v));
 const priceFactsComplete=typeof s.momentum20Pct==='number'&&Number.isFinite(s.momentum20Pct)&&typeof s.momentumStartDate==='string'&&typeof s.historyObservations==='number'&&Array.isArray(s.historyProof)&&s.historyProof.length===s.historyObservations&&s.historyProof.length>=15&&s.historyProof.length<=20&&typeof s.avgVolume20==='number'&&Number.isFinite(s.avgVolume20)&&typeof s.avgDailyValue==='number'&&Number.isFinite(s.avgDailyValue);
 const scoredNews=s.evidence.filter(e=>e.eligible);
 const newsBonus=s.components?.find(c=>c.name==='News sentiment')?.value??null;
 const newsProofComplete=scoredNews.length<=64&&(scoredNews.length===0?newsBonus===null:typeof newsBonus==='number'&&Number.isFinite(newsBonus))&&scoredNews.every(e=>[e.articleId,e.tagId,e.clusterId,e.sourceId,e.publisher,e.publisherGroup,e.sourceType,e.sourcePolicyUpdatedAt,e.headline,e.originalUrl,e.publishedAt,e.taggedAt].every(x=>typeof x==='string'&&x.length>0)&&Number.isFinite(Date.parse(e.sourcePolicyUpdatedAt!))&&Number.isFinite(Date.parse(e.taggedAt))&&Number.isFinite(Date.parse(e.publishedAt))&&e.independenceVerified===true&&[e.sentiment,e.confidence,e.impact,e.horizon].every(x=>typeof x==='number'&&Number.isFinite(x))&&['up','down','neutral'].includes(e.direction));
 const fundamental=s.fundamental;
 const fundamentalProofComplete=!fundamental||[fundamental.id,fundamental.asOf,fundamental.originalSourceUrl,fundamental.recordedAt].every(x=>typeof x==='string'&&x.length>0)&&Number.isFinite(fundamental.pe)&&Number.isFinite(fundamental.dividendYield);
 const priceReady=freshQuote&&priceSource!==null&&completePriceParts&&priceFactsComplete&&newsProofComplete&&fundamentalProofComplete&&s.score!==null&&s.volume!==null&&s.volume>0&&[0,3].every(i=>s.checklist[i]?.status==='pass');
 const priceFacts=priceReady?{momentum20Pct:s.momentum20Pct!,momentumStartDate:s.momentumStartDate!,historyObservations:s.historyObservations!,avgVolume20:s.avgVolume20!,avgDailyValue:s.avgDailyValue!,volume:s.volume!,priceWeighted:priceParts.reduce<number>((a,b)=>a+(b??0),0),history:s.historyProof!}:null;
 const scoreFundamental=priceReady&&fundamental?{id:fundamental.id,pe:fundamental.pe,dividendYield:fundamental.dividendYield,asOf:fundamental.asOf,sourceUrl:fundamental.originalSourceUrl!,recordedAt:fundamental.recordedAt,provenance:fundamental.provenance??'owner_assertion' as const}:null;
 const scoreNews=priceReady?scoredNews.map(e=>({articleId:e.articleId,tagId:e.tagId!,taggedAt:e.taggedAt,direction:e.direction,clusterId:e.clusterId,sourceId:e.sourceId!,sourceName:e.publisher,publisherGroup:e.publisherGroup!,sourceType:e.sourceType,independenceVerified:e.independenceVerified!,sourcePolicyUpdatedAt:e.sourcePolicyUpdatedAt!,headline:e.headline,url:e.originalUrl!,publishedAt:e.publishedAt,sentiment:e.sentiment!,confidence:e.confidence!,impact:e.impact!,horizon:e.horizon!})).sort((a,b)=>a.articleId.localeCompare(b.articleId)):[];
 // A verified shared holding has its own exit context. Missing buy-only score
 // components must not hide a hold, trim or sell-watch for a fresh quote.
 const positionContext=freshQuote&&priceSource!==null?positions.filter(p=>p.symbol===s.symbol):[];
 const allowedActions:string[]=priceReady&&s.score!==null&&s.checklist[1]?.status==='pass'&&s.checklist[4]?.status==='pass'&&s.score>=(signals.signalThresholds?.minScore??60)&&s.levels!==null?['buyNow']:[];
 if(positionContext.some(p=>p.action==='sellWatch'))allowedActions.push('sellWatch');else if(positionContext.some(p=>p.action==='trim'))allowedActions.push('trim');else if(positionContext.some(p=>p.action==='hold'))allowedActions.push('hold');
 const quote=priceBySymbol.get(s.symbol);
 return {symbol:s.symbol,eligible:allowedActions.length>0&&freshQuote,evidence:signalEvidence,score:priceReady?s.score:null,priceFacts,scoreFundamental,scoreNewsBonus:priceReady?newsBonus:null,scoreNews,levels:freshQuote?s.levels:null,tradeDate:s.tradeDate,price:freshQuote?s.price:null,changePct:freshQuote&&quote?.changePctSource==='official'?quote.changePct:null,policyVersion:s.policyVersion,allowedActions:freshQuote?allowedActions:[],positionContext:freshQuote?positionContext:[]};
 }).sort((a,b)=>a.symbol.localeCompare(b.symbol)),knownSymbols:signals.market.prices.map(p=>p.symbol).sort(),gaps:[...(session?.trade_date!==due.data[0].calendar_date?['Latest due NGX closing prices are unavailable.']:[]),...(signals.unavailable?['Stored signal inputs are unavailable.']:signals.signals.some(s=>s.score!==null)?[]:['Complete verified stock signal inputs are unavailable.']),...([...heldSymbols].some(symbol=>!selectedSymbols.has(symbol))?['Some holdings are omitted from this bounded report.']:[]),'Company financial evidence is incomplete for long-term investment research.'],houseRevision:house.data?.[0]?.revision??0};
 if(trigger==='manual'&&!material(snapshot,(previous.data?.[0]?.snapshot??null) as ReportSnapshot|null)){await status('Skipped: stored inputs are unchanged or not material.');return {status:'skipped',count:0};}
 if(evidence.length===0){await status('Material data gap: no verified price or cited news source is available; stock actions remain unavailable.');return {status:'unavailable',count:0};}
 const prompt=makeGroundedReportPrompt(snapshot),maximum=costMicro(setup.price,100000,MAX_REPORT_OUTPUT_TOKENS,0,MAX_REPORT_OUTPUT_TOKENS);
 if(!Number.isFinite(deadlineAt)||deadlineAt-Date.now()<48000)throw Error('Insufficient request runtime');
 try{await countReportInput(setup.provider,{...setup,...prompt,deadlineAt,requestId:'forecast-preflight',maxOutputTokens:MAX_REPORT_OUTPUT_TOKENS});}
 catch(error){const reason=providerFailureReason(error);await status('Forecast input count failed: '+reason+'.');try{if(!await emitAlert({kind:'job_failed',detail:'Forecast input count failed; stage=report_input_count; input='+slot+'; reason='+reason+'.'}))console.error('Forecast count alert unavailable');}catch{console.error('Forecast count alert unavailable');}return {status:'unavailable',count:0};}
 if(deadlineAt-Date.now()<45000)throw Error('Insufficient request runtime');
 const grant=await db.rpc('forecast_reserve_grounded',{p_fingerprint:createHash('sha256').update(fingerprint(snapshot)+':'+slot).digest('hex'),p_window:slot,p_snapshot:snapshot,p_provider:setup.provider,p_model:setup.model,p_version:PRICING_VERSION});if(grant.error){const reason=reservationFailureReason(grant.error),detail='Forecast reservation failed; stage=forecast_reserve_grounded; input='+slot+'; reason='+reason+'.';await status(detail);try{if(!await emitAlert({kind:'job_failed',detail}))console.error('Forecast reservation alert unavailable');}catch{console.error('Forecast reservation alert unavailable');}return {status:'unavailable',count:0};}if(!grant.data){await status('Skipped: this snapshot was already attempted, a slot is occupied, or shared budget is unavailable.');return {status:'skipped',count:0};}
 reservation=grant.data;
 const result=await (setup.provider==='openai'?openaiProvider:anthropicProvider).tag({...setup,...prompt,deadlineAt,requestId:reservation!,maxOutputTokens:MAX_REPORT_OUTPUT_TOKENS});
 if(costMicro(setup.price,result.input,result.output,result.cached,MAX_REPORT_OUTPUT_TOKENS)>maximum)throw Error('Usage exceeds reservation');
 trustedUsage=true;
 let content:GroundedBatchSelection|null=null,rejection:ReportRejection|null=result.text===null?(result.rejection??'provider_shape'):null;
 if(result.text!==null){let parsed:unknown;try{parsed=JSON.parse(result.text);}catch{rejection='json';}if(rejection===null)try{content=validateGroundedReportSelection(parsed,snapshot);}catch{rejection='schema';}}
 const settle=await db.rpc('forecast_settle_checked_numeric',{p_reservation:reservation,p_input:result.input,p_output:result.output,p_cached:result.cached,p_request:result.requestId,p_content:content,p_rejection:rejection,p_field:null,p_numeric_diagnostics:[]});if(settle.error)throw Error('Report settlement unavailable');return {status:settle.data?'reported':'invalid',count:settle.data?1:0};
 }catch(error){
  if(reservation){
   // A complete measured response is not missing usage. Failed accounting must
   // retain the independent safety fence rather than convert it to a max charge.
   if(!trustedUsage)try{const charged=await db.rpc('llm_settle_unverified_max',{p_reservation:reservation,p_reason:providerFailureReason(error)});if(charged.error)throw Error('Conservative settlement unavailable');return {status:'unverified',count:0};}catch{/* Preserve safety below when conservative accounting itself fails. */}
   await failureAlert();const r=await db.rpc('llm_mark_uncertain',{p_reservation:reservation});if(r.error)console.error('Forecast usage fence unavailable');return {status:'uncertain',count:0};
  }
  await failureAlert();try{await status('Forecast job failed before dispatch. Stored evidence or configuration could not be verified.');}catch{console.error('Forecast status unavailable');}console.error('Forecast job unavailable');return {status:'unavailable',count:0};
 }
}
