import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as crypto from 'node:crypto';
import ts from 'typescript';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import {renderToStaticMarkup} from 'react-dom/server';
import * as llm from '../lib/llm/policy.mjs';
import * as report from '../lib/reports/policy.mjs';
import * as grounded from '../lib/reports/grounded-report.mjs';
import {fetchCompletePages} from '../lib/market/pagination.mjs';
import {computeSignal,safeEvidenceUrl} from '../lib/signals/policy.mjs';
import {watDate} from '../lib/market/validation.mjs';

// No network, provider, production database, or existing fixture helper. The
// caller provisions and later drops a fresh disposable Postgres database.
const enabled=process.env.FORECAST_GROUNDED_E2E==='1';
const mode=process.env.FORECAST_GROUNDED_E2E_MODE??'price';
function testConnection(){
 const {PGDATABASE:db,PGHOST:host,PGPORT:port}=process.env;
 if(!/^[A-Za-z0-9_]+_disposable$/.test(db??'')||!host?.startsWith('/')||!/^[0-9]{1,5}$/.test(port??'')||Number(port)<1||Number(port)>65535)throw Error('Explicit local disposable PostgreSQL database required');
 return {db,host,port};
}
function sql(text){
 const {db,host,port}=testConnection();
 const env={PATH:process.env.PATH??'/usr/bin:/bin',PGHOST:host,PGPORT:port,PGDATABASE:db};
 if(process.env.PGUSER)env.PGUSER=process.env.PGUSER;
 const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-h',host,'-p',port,'-d',db],{input:text,encoding:'utf8',env,maxBuffer:4_000_000});
 if(result.error||result.status!==0)throw Error(`Disposable PostgreSQL error: ${result.stderr||result.error?.message||'unknown'}`);
 return result.stdout.trim();
}
function q(value){if(value===null||value===undefined)return 'NULL';if(typeof value==='boolean')return value?'true':'false';if(typeof value==='number'){if(!Number.isFinite(value))throw Error('Invalid SQL number');return String(value);}if(typeof value!=='string')throw Error('Invalid SQL parameter');return "'"+value.replaceAll("'","''")+"'";}
function json(value){return value===null||value===undefined?'NULL':`${q(JSON.stringify(value))}::jsonb`;}
function ident(name){if(!/^[a-z_][a-z0-9_]*$/.test(name))throw Error('Invalid identifier');return `"${name}"`;}
function parsed(query){const output=sql(query);return output?JSON.parse(output):null;}
function database(calls){
 return {
  from(table){
   const name=ident(table),where=[],ordering=[];let fields='*',limit=null,offset=0;
   const qb={
    select(value){fields=value==='*'?'*':value.split(',').map(x=>ident(x.trim())).join(',');return qb;},
    eq(field,value){where.push(`${ident(field)}=${q(value)}`);return qb;},
    is(field,value){if(value!==null)throw Error('Unsupported synthetic filter');where.push(`${ident(field)} is null`);return qb;},
    gte(field,value){where.push(`${ident(field)}>=${q(value)}`);return qb;},
    lte(field,value){where.push(`${ident(field)}<=${q(value)}`);return qb;},
    in(field,values){where.push(values.length?`${ident(field)} in (${values.map(q).join(',')})`:'false');return qb;},
    order(field,options={}){ordering.push(`${ident(field)} ${options.ascending===false?'desc':'asc'}`);return qb;},
    limit(value){limit=value;return qb;},range(start,end){offset=start;limit=end-start+1;return qb;},
    async single(){const result=await run();return {...result,data:result.data[0]??null};},
    async maybeSingle(){const result=await run();return {...result,data:result.data[0]??null};},
    then(resolve,reject){return run().then(resolve,reject);},
   };
   async function run(){
    const predicate=where.length?' where '+where.join(' and '):'',order=ordering.length?' order by '+ordering.join(','):'',bounds=(limit===null?'':` limit ${Number(limit)}`)+(offset?` offset ${Number(offset)}`:'');
    const result=parsed(`select jsonb_build_object('data',coalesce((select jsonb_agg(to_jsonb(r)) from (select ${fields} from public.${name}${predicate}${order}${bounds}) r),'[]'::jsonb),'count',(select count(*) from public.${name}${predicate}))::text;`);
    return {...result,error:null};
   }
   return qb;
  },
  async rpc(name,args={}){
   calls.push({name,args});let expression;
   switch(name){
    case 'llm_expire_uncertain':expression='public.llm_expire_uncertain()';break;
    case 'forecast_record_status':expression=`public.forecast_record_status(${q(args.p_reason)})`;break;
    case 'forecast_reserve_grounded':expression=`public.forecast_reserve_grounded(${q(args.p_fingerprint)},${q(args.p_window)},${json(args.p_snapshot)},${q(args.p_provider)},${q(args.p_model)},${q(args.p_version)})`;break;
    case 'forecast_settle_checked_numeric':expression=`public.forecast_settle_checked_numeric(${q(args.p_reservation)}::uuid,${q(args.p_input)},${q(args.p_output)},${q(args.p_cached)},${q(args.p_request)},${json(args.p_content)},${q(args.p_rejection)},${q(args.p_field)},${json(args.p_numeric_diagnostics)})`;break;
    case 'llm_mark_uncertain':expression=`public.llm_mark_uncertain(${q(args.p_reservation)}::uuid)`;break;
    case 'llm_settle_unverified_max':expression=`public.llm_settle_unverified_max(${q(args.p_reservation)}::uuid,${q(args.p_reason)})`;break;
    default:throw Error(`Unimplemented test RPC: ${name}`);
   }
   try{return {data:parsed(`select to_jsonb(${expression})::text;`),error:null};}catch(error){return {data:null,error};}
  },
 };
}
function seed(withNews=false){
 const previousVolume=withNews?400000:200000,currentPrice=withNews?106.6667:120,currentVolume=withNews?266667:200000;
 sql(`begin;
 do $$declare d date:=public.forecast_due_session(clock_timestamp()); days integer; url text; begin
  if current_database() !~ '^[A-Za-z0-9_]+_disposable$' then raise exception 'Disposable database required';end if;
  if d is null or exists(select 1 from public.market_instruments where symbol='E2EPRICE') or exists(select 1 from public.market_verified_sessions) or exists(select 1 from public.forecast_reports) then raise exception 'Fresh synthetic database required';end if;
  select count(*) into days from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<d and calendar_date>=d-32 order by calendar_date desc limit 20) x;
  if days<>20 then raise exception 'Twenty calendar sessions required';end if;
  insert into public.market_instruments(market,symbol,currency,name,sector) values('NGX','E2EPRICE','NGN','Synthetic Forecast Issuer PLC','Banking');
  insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
   select 'NGX','E2EPRICE','NGN',calendar_date,100,${previousVolume},'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf' from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<d and calendar_date>=d-32 order by calendar_date desc limit 20) x;
  url:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(d,'DD-MM-YYYY')||'.pdf';
  insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url) values('NGX','E2EPRICE','NGN',d,${currentPrice},${currentVolume},url);
  insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
   select trade_date,source_url,repeat('a',64),1,'[{"symbol":"E2EPRICE","name":"Synthetic Forecast Issuer PLC"}]'::jsonb from public.market_eod_prices where symbol='E2EPRICE';
 end $$; commit;`);
}
function seedScoreNews(){
 sql(`begin; do $$begin
  if current_database() !~ '^[A-Za-z0-9_]+_disposable$' then raise exception 'Disposable database required';end if;
  perform set_config('session_replication_role','replica',true);
  insert into public.news_sources(id,name,feed_url,feed_hosts,article_hosts,source_type,publisher_group,independence_verified,readiness,readiness_note,score_policy_updated_at) values
   ('synthetic_one','Synthetic Publisher One','https://publisherone.test/feed',array['publisherone.test'],array['publisherone.test'],'news','synthetic_group_one',true,'ready','Synthetic test only',clock_timestamp()-interval '72 hours'),
   ('synthetic_two','Synthetic Publisher Two','https://publishertwo.test/feed',array['publishertwo.test'],array['publishertwo.test'],'news','synthetic_group_two',true,'ready','Synthetic test only',clock_timestamp()-interval '72 hours');
  insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('d2000000-0000-4000-8000-000000000001','Synthetic stock news','synthetic stock news',clock_timestamp()-interval '48 hours',clock_timestamp()-interval '48 hours');
  insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,first_seen_at,item_key) values
   ('d2000000-0000-4000-8000-000000000002','synthetic_one','d2000000-0000-4000-8000-000000000001','Synthetic first issuer headline','https://publisherone.test/first',clock_timestamp()-interval '48 hours',clock_timestamp()-interval '48 hours',repeat('1',64)),
   ('d2000000-0000-4000-8000-000000000003','synthetic_two','d2000000-0000-4000-8000-000000000001','Synthetic second issuer headline','https://publishertwo.test/second',clock_timestamp()-interval '48 hours',clock_timestamp()-interval '48 hours',repeat('2',64));
  insert into public.llm_days(wat_day) values((clock_timestamp() at time zone 'Africa/Lagos')::date-2) on conflict do nothing;
  insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values
   ('d2000000-0000-4000-8000-000000000004','d2000000-0000-4000-8000-000000000002',(clock_timestamp() at time zone 'Africa/Lagos')::date-2,'anthropic','fixture','fixture',1,'settled'),
   ('d2000000-0000-4000-8000-000000000005','d2000000-0000-4000-8000-000000000003',(clock_timestamp() at time zone 'Africa/Lagos')::date-2,'anthropic','fixture','fixture',1,'settled');
  insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values
   ('d2000000-0000-4000-8000-000000000004',1,1,0,0,'synthetic-news-one'),('d2000000-0000-4000-8000-000000000005',1,1,0,0,'synthetic-news-two');
  insert into public.news_tags(id,article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,created_at) values
   ('d2000000-0000-4000-8000-000000000006','d2000000-0000-4000-8000-000000000002','d2000000-0000-4000-8000-000000000004','Synthetic summary','Synthetic reason','[{"symbol":"E2EPRICE","direction":"up"}]','[]','earnings',1,1,7,1,clock_timestamp()-interval '47 hours 59 minutes'),
   ('d2000000-0000-4000-8000-000000000007','d2000000-0000-4000-8000-000000000003','d2000000-0000-4000-8000-000000000005','Synthetic summary','Synthetic reason','[{"symbol":"E2EPRICE","direction":"up"}]','[]','earnings',1,1,7,1,clock_timestamp()-interval '47 hours 59 minutes');
  perform set_config('session_replication_role','origin',true);
 end $$;commit;`);
}
function seedLegacyReport(){
 sql(`begin; do $$declare prior_day date:=(clock_timestamp() at time zone 'Africa/Lagos')::date-1; reservation uuid; attempt uuid; old_snapshot jsonb; old_content jsonb; price_id text; begin
  if current_database() !~ '^[A-Za-z0-9_]+_disposable$' then raise exception 'Disposable database required';end if;
  select snapshot-'reportPolicy'-'signalThresholds' into old_snapshot from public.forecast_reports where trigger='synthetic-e2e-scheduled';
  if old_snapshot is null then raise exception 'Synthetic v2 baseline unavailable';end if;
  price_id:=old_snapshot#>>'{sources,0,id}';
  old_content:=jsonb_build_object('headline',jsonb_build_object('text','Verified NGX prices are available.','evidence',jsonb_build_array(price_id)),'whatChanged','[]'::jsonb,'buyNow','[]'::jsonb,'trim','[]'::jsonb,'sellWatch','[]'::jsonb,'hold','[]'::jsonb,'bull','[]'::jsonb,'base','[]'::jsonb,'bear','[]'::jsonb,'risks','[]'::jsonb,'calendar','[]'::jsonb,'scorecard','[]'::jsonb);
  insert into public.llm_days(wat_day) values(prior_day) on conflict do nothing;
  insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,purpose,max_output_tokens) values(null,prior_day,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed',300000,'settled','report',6000) returning id into reservation;
  insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(reservation,0,0,0,0,'synthetic-legacy-fixture');
  insert into public.forecast_attempts(fingerprint,trigger_window,snapshot,reservation_id) values(repeat('9',64),'synthetic-legacy',old_snapshot,reservation) returning id into attempt;
  insert into public.forecast_reports(attempt_id,reservation_id,trigger,snapshot,content,provider,model,policy_version,created_at) values(attempt,reservation,'synthetic-legacy',old_snapshot,old_content,'anthropic','claude-sonnet-5-5','cited-report-v1',clock_timestamp()-interval '1 day');
 end $$;commit;`);
}
function moduleFromTs(path,deps,globals={}){
 const src=readFileSync(new URL(path,import.meta.url),'utf8'),js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,exports={};
 runInNewContext(`(function(exports,require){${js}\n})`,{Date,JSON,Set,Map,Math,Buffer,URL,process:{env:{}},console:{error(){}},...globals})(exports,name=>{if(!(name in deps))throw Error(`Missing synthetic dependency ${name}`);return deps[name];});return exports;
}
function signalResult(withNews=false){
 const input=parsed(`select jsonb_build_object('tradeDate',public.forecast_due_session(clock_timestamp()),'calendar',(select jsonb_agg(jsonb_build_object('calendar_date',calendar_date,'is_trading_day',is_trading_day) order by calendar_date) from public.market_calendar where market='NGX' and calendar_date between public.forecast_due_session(clock_timestamp())-40 and (clock_timestamp() at time zone 'Africa/Lagos')::date),'history',(select jsonb_agg(jsonb_build_object('symbol',symbol,'market',market,'currency',currency,'trade_date',trade_date,'close',close,'volume',volume) order by trade_date) from public.market_eod_prices where symbol='E2EPRICE'),'articles',coalesce((select jsonb_agg(to_jsonb(a)) from public.news_articles a where source_id in ('synthetic_one','synthetic_two')),'[]'::jsonb),'tags',coalesce((select jsonb_agg(to_jsonb(t)) from public.news_tags t where t.article_id in (select id from public.news_articles where source_id in ('synthetic_one','synthetic_two'))),'[]'::jsonb),'sources',coalesce((select jsonb_agg(to_jsonb(s)) from public.news_sources s where id in ('synthetic_one','synthetic_two')),'[]'::jsonb))::text;`);
 const stock={symbol:'E2EPRICE',name:'Synthetic Forecast Issuer PLC',sector:'Banking',market:'NGX',currency:'NGN',price:withNews?106.6667:120,volume:withNews?266667:200000,tradeDate:input.tradeDate,stale:false};
 const computed=computeSignal(stock,{calendar:input.calendar,history:input.history,articles:input.articles,tags:input.tags,sources:input.sources,houseRules:{pauseNewTrades:false,stopPct:10,target1Pct:15,target2Pct:30},houseRevision:0,signalThresholds:{minScore:60,minCoverage:80},now:new Date()});
 return {signals:[computed],unavailable:false,market:{enabled:true,prices:[{symbol:stock.symbol,price:stock.price,tradeDate:stock.tradeDate,stale:false,changePct:null,changePctSource:'official'}]},houseRevision:0,signalThresholds:{minScore:60,minCoverage:80},signalThresholdsSourceId:null};
}

test('actual runner, PostgreSQL admission and settlement, and deterministic read rendering',{skip:!enabled||mode!=='price',timeout:60000},async()=>{
 testConnection();seed();
 const calls=[],db=database(calls),alerts=[];let providerCalls=0,bad=false;
 const provider={async tag(request){providerCalls++;const prompt=JSON.parse(request.user),chosen=prompt.signals.find(s=>s.symbol==='E2EPRICE');assert.ok(chosen?.allowedActions.includes('buyNow'));const content={headlineSourceId:prompt.headlineSourceIds.find(x=>x.startsWith('ngx-eod:')),selections:[{symbol:'E2EPRICE',action:'buyNow',drivers:['momentum','volume'],scenarioFocus:'balanced',sourceId:null}]};if(bad)content.selections[0].text='Fabricated profits and guaranteed returns';return {text:JSON.stringify(content),input:1000,output:100,cached:0,requestId:`synthetic-e2e-${providerCalls}`};}};
 const deps={'node:crypto':crypto,'server-only':{},'@/lib/auth/session':{requireOwner:async()=>({role:'owner'})},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/alerts':{emitAlert:async value=>{alerts.push(value);return true;}},'@/lib/signals/queries':{readSignalsForJob:async()=>signalResult()},'@/lib/paper/report-input':{readSharedReportPositionsForJob:async()=>parsed('select public.paper_shared_report_inputs()::text;')},'@/lib/market/pagination.mjs':{fetchCompletePages},'@/lib/signals/policy.mjs':{safeEvidenceUrl},'@/lib/market/validation.mjs':{watDate},'@/lib/llm/policy.mjs':{...llm,reportConfig:()=>({provider:'anthropic',model:'claude-sonnet-5-5',key:'synthetic',price:llm.pricing('anthropic','claude-sonnet-5-5')})},'@/lib/llm/providers':{openaiProvider:provider,anthropicProvider:provider,providerFailureReason:()=> 'unknown',countReportInput:async()=>1000},'./policy.mjs':{...report,reportSlot:()=> 'synthetic-e2e-scheduled'},'./grounded-report.mjs':grounded};
 const runner=moduleFromTs('../lib/reports/runner.ts',deps);
 const success=await runner.runForecastJob('scheduled');assert.equal(success.status,'reported',JSON.stringify({success,alerts,calls:calls.map(x=>x.name)}));assert.equal(providerCalls,1);
 const stored=parsed(`select row_to_json(r)::text from (select f.policy_version,f.snapshot,f.content,l.maximum_micro,u.input_tokens,u.output_tokens,u.provider_request_id from public.forecast_reports f join public.llm_reservations l on l.id=f.reservation_id join public.llm_usage_ledger u on u.reservation_id=f.reservation_id where f.trigger='synthetic-e2e-scheduled') r;`);
 assert.equal(stored.policy_version,'grounded-report-v2');assert.ok(Number(stored.maximum_micro)>0&&Number(stored.maximum_micro)<=300000);assert.equal(stored.input_tokens,1000);assert.equal(stored.output_tokens,100);assert.equal(stored.provider_request_id,'synthetic-e2e-1');
 const frozen=stored.snapshot.signals.find(s=>s.symbol==='E2EPRICE');assert.equal(frozen.eligible,true);assert.ok(frozen.priceFacts.historyObservations>=15&&frozen.priceFacts.historyObservations<=20);assert.equal(frozen.score,78);assert.ok(frozen.evidence.includes(`ngx-eod:${frozen.tradeDate}`));
 const verified=parsed(`select jsonb_build_object('history',f.snapshot#>'{signals,0,priceFacts}'=public.forecast_verified_price_facts('E2EPRICE',(f.snapshot#>>'{signals,0,tradeDate}')::date,(f.snapshot->>'cutoff')::timestamptz),'score',(f.snapshot#>>'{signals,0,score}')::integer=public.forecast_verified_full_score('E2EPRICE',(f.snapshot#>>'{signals,0,tradeDate}')::date,(f.snapshot->>'cutoff')::timestamptz),'source',exists(select 1 from public.market_verified_sessions v where v.trade_date=(f.snapshot#>>'{signals,0,tradeDate}')::date and f.snapshot#>>'{sources,0,id}'='ngx-eod:'||v.trade_date::text and f.snapshot#>>'{sources,0,url}'=v.source_url))::text from public.forecast_reports f where f.trigger='synthetic-e2e-scheduled';`);
 assert.deepEqual(verified,{history:true,score:true,source:true});
 assert.equal(stored.content.selections[0].action,'buyNow');const display=grounded.renderGroundedReport(stored.snapshot,stored.content);assert.equal(display.buyNow.length,1);assert.match(display.buyNow[0].text,/Momentum:/);assert.deepEqual(display.buyNow[0].evidence,[`ngx-eod:${frozen.tradeDate}`]);
 seedLegacyReport();
 const readDeps={'server-only':{},'@/lib/auth/session':{requireUser:async()=>({role:'owner'})},'@/lib/auth/supabase':{adminClient:()=>db},'next/cache':{unstable_noStore(){}},'@/lib/llm/policy.mjs':{...llm,reportConfig:()=>({})},'./policy.mjs':report,'./grounded-report.mjs':grounded};
 const reader=moduleFromTs('../lib/reports/queries.ts',readDeps),state=await reader.getForecastState();assert.equal(state.unavailable,false);assert.equal(state.latest.policyVersion,'grounded-report-v2');const legacy=state.history.find(r=>r.policyVersion==='cited-report-v1');assert.ok(legacy);assert.equal(legacy.content.headline.text,'Verified NGX prices are available.');
 bad=true;
 // Manual mode uses a distinct real time window. Override only materiality here
 // so this test can exercise rejection without inventing changed market data.
 const secondDeps={...deps,'./policy.mjs':{...report,reportSlot:()=> 'synthetic-e2e-scheduled',material:()=>true}};
 const second=moduleFromTs('../lib/reports/runner.ts',secondDeps);const rejected=await second.runForecastJob('manual');assert.equal(rejected.status,'invalid',JSON.stringify({rejected,alerts,calls:calls.map(x=>x.name)}));assert.equal(providerCalls,2);
 const rejectedProof=parsed(`select jsonb_build_object('state',r.state,'maximum',r.maximum_micro,'input',u.input_tokens,'output',u.output_tokens,'request',u.provider_request_id,'reason',d.reason,'reports',(select count(*) from public.forecast_reports f where f.reservation_id=r.id))::text from public.llm_reservations r join public.llm_usage_ledger u on u.reservation_id=r.id join public.forecast_attempt_diagnostics d on d.reservation_id=r.id where u.provider_request_id='synthetic-e2e-2';`);
 assert.equal(rejectedProof.state,'settled');assert.ok(Number(rejectedProof.maximum)>0&&Number(rejectedProof.maximum)<=300000);assert.equal(rejectedProof.input,1000);assert.equal(rejectedProof.output,100);assert.equal(rejectedProof.reports,0);
 assert.equal(rejectedProof.reason,'schema');
 assert.equal(calls.filter(c=>c.name==='forecast_reserve_grounded').length,2);assert.equal(calls.filter(c=>c.name==='forecast_settle_checked_numeric').length,2);
});

test('older corroborated score news is withheld from the model but visibly attributed with its limitation',{skip:!enabled||mode!=='news',timeout:60000},async()=>{
 testConnection();seed(true);seedScoreNews();
 const calculated=signalResult(true),signal=calculated.signals[0];assert.equal(signal.score,61);assert.equal(signal.evidence.filter(e=>e.eligible).length,2);
 const scoreProof=parsed("select jsonb_build_object('price',public.forecast_verified_price_score('E2EPRICE',public.forecast_due_session(clock_timestamp()),clock_timestamp()),'full',public.forecast_verified_full_score('E2EPRICE',public.forecast_due_session(clock_timestamp()),clock_timestamp()),'bonus',public.forecast_verified_news_bonus('E2EPRICE',clock_timestamp()))::text;");
 assert.deepEqual(scoreProof,{price:55,full:61,bonus:6});
 const calls=[],db=database(calls),alerts=[];let providerCalls=0;
 const provider={async tag(request){
  providerCalls++;const prompt=JSON.parse(request.user),chosen=prompt.signals.find(s=>s.symbol==='E2EPRICE');
  assert.ok(chosen.allowedActions.includes('buyNow'));assert.ok(chosen.drivers.includes('news'));assert.equal(chosen.score,61);assert.equal(chosen.newsBonus,6);
  assert.deepEqual(chosen.modelTaggedScoreNewsSample??[],[]);assert.doesNotMatch(request.user,/Synthetic first issuer headline|Synthetic second issuer headline|Synthetic Publisher (?:One|Two)|Synthetic summary|d2000000-0000-4000-8000-00000000000[23]/);assert.match(request.system,/ticker associations are unverified/);
  const content={headlineSourceId:prompt.headlineSourceIds.find(x=>x.startsWith('ngx-eod:')),selections:[{symbol:'E2EPRICE',action:'buyNow',drivers:['momentum','news'],scenarioFocus:'balanced',sourceId:null}]};
  return {text:JSON.stringify(content),input:1000,output:100,cached:0,requestId:'synthetic-news-e2e'};
 }};
 const deps={'node:crypto':crypto,'server-only':{},'@/lib/auth/session':{requireOwner:async()=>({role:'owner'})},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/alerts':{emitAlert:async value=>{alerts.push(value);return true;}},'@/lib/signals/queries':{readSignalsForJob:async()=>signalResult(true)},'@/lib/paper/report-input':{readSharedReportPositionsForJob:async()=>parsed('select public.paper_shared_report_inputs()::text;')},'@/lib/market/pagination.mjs':{fetchCompletePages},'@/lib/signals/policy.mjs':{safeEvidenceUrl},'@/lib/market/validation.mjs':{watDate},'@/lib/llm/policy.mjs':{...llm,reportConfig:()=>({provider:'anthropic',model:'claude-sonnet-5-5',key:'synthetic',price:llm.pricing('anthropic','claude-sonnet-5-5')})},'@/lib/llm/providers':{openaiProvider:provider,anthropicProvider:provider,providerFailureReason:()=> 'unknown',countReportInput:async()=>1000},'./policy.mjs':{...report,reportSlot:()=> 'synthetic-news-scheduled'},'./grounded-report.mjs':grounded};
 const runner=moduleFromTs('../lib/reports/runner.ts',deps),outcome=await runner.runForecastJob('scheduled');assert.equal(outcome.status,'reported',JSON.stringify({outcome,alerts,calls:calls.map(c=>c.name)}));assert.equal(providerCalls,1);
 const stored=parsed("select row_to_json(r)::text from (select f.policy_version,f.snapshot,f.content,l.maximum_micro,u.input_tokens,u.output_tokens from public.forecast_reports f join public.llm_reservations l on l.id=f.reservation_id join public.llm_usage_ledger u on u.reservation_id=f.reservation_id where f.trigger='synthetic-news-scheduled') r;");
 assert.equal(stored.policy_version,'grounded-report-v2');assert.ok(Number(stored.maximum_micro)>0&&Number(stored.maximum_micro)<=300000);assert.equal(stored.input_tokens,1000);assert.equal(stored.output_tokens,100);
 const frozen=stored.snapshot.signals.find(s=>s.symbol==='E2EPRICE');assert.equal(frozen.score,61);assert.equal(frozen.scoreNewsBonus,6);assert.equal(frozen.scoreNews.length,2);assert.equal(stored.content.selections[0].sourceId,null);assert.equal(stored.snapshot.sources.filter(s=>!s.id.startsWith('ngx-eod:')).length,0);
 const contributors=frozen.scoreNews;assert.equal(new Set(contributors.map(x=>x.publisherGroup)).size,2);assert.ok(contributors.every(x=>x.independenceVerified===true&&x.tagId&&x.articleId&&x.sourcePolicyUpdatedAt));
 for(const item of contributors){const age=Date.parse(stored.snapshot.cutoff)-Date.parse(item.publishedAt);assert.ok(age>47*3600000&&age<49*3600000);}
 const actual=parsed(`select coalesce(jsonb_agg(jsonb_build_object('articleId',e.article_id,'tagId',e.tag_id,'sourceId',e.source_id,'url',e.url,'publishedAt',e.published_at,'direction',e.direction,'independenceVerified',e.independence_verified) order by e.article_id),'[]'::jsonb)::text from public.forecast_verified_news_evidence('E2EPRICE',${q(stored.snapshot.cutoff)}::timestamptz) e;`);
 assert.equal(actual.length,2);for(const item of actual){const frozenItem=contributors.find(x=>x.articleId===item.articleId);assert.ok(frozenItem);assert.equal(frozenItem.tagId,item.tagId);assert.equal(frozenItem.sourceId,item.sourceId);assert.equal(frozenItem.url,item.url);assert.equal(frozenItem.direction,item.direction);assert.equal(frozenItem.independenceVerified,item.independenceVerified);assert.equal(Date.parse(frozenItem.publishedAt),Date.parse(item.publishedAt));}
 const readDeps={'server-only':{},'@/lib/auth/session':{requireUser:async()=>({role:'owner'})},'@/lib/auth/supabase':{adminClient:()=>db},'next/cache':{unstable_noStore(){}},'@/lib/llm/policy.mjs':{...llm,reportConfig:()=>({})},'./policy.mjs':report,'./grounded-report.mjs':grounded};
 const reader=moduleFromTs('../lib/reports/queries.ts',readDeps),state=await reader.getForecastState();assert.equal(state.unavailable,false);assert.match(state.latest.content.buyNow[0].text,/ticker associations are unverified/);assert.doesNotMatch(state.latest.content.buyNow[0].text,/Synthetic first issuer headline|Synthetic second issuer headline/);
 const Card=({children})=>React.createElement('section',null,children),Link=({href,children,...props})=>React.createElement('a',{href,...props},children);
 const component=moduleFromTs('../components/forecast-report.tsx',{'react/jsx-runtime':jsxRuntime,'next/link':{default:Link},'./market-ui':{Card}});
 const html=renderToStaticMarkup(React.createElement(component.ForecastReportView,{report:state.latest}));
 assert.match(html,/href="https:\/\/publisherone\.test\/first"/);assert.match(html,/href="https:\/\/publishertwo\.test\/second"/);assert.match(html,/ticker associations are automated and unverified/);assert.match(html,/Synthetic first issuer headline/);assert.match(html,/Synthetic second issuer headline/);
 assert.equal(calls.filter(c=>c.name==='forecast_reserve_grounded').length,1);assert.equal(calls.filter(c=>c.name==='forecast_settle_checked_numeric').length,1);assert.equal(providerCalls,1);
});
