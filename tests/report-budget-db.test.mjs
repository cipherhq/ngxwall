import test from 'node:test';import assert from 'node:assert/strict';import {sanitizeReportNumbers,validateReport} from '../lib/reports/policy.mjs';import {spawn,spawnSync} from 'node:child_process';
const enabled=process.env.REPORT_BUDGET_DISPOSABLE==='1';
const run=(args,env=process.env)=>{const r=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1',...args],{encoding:'utf8',env});assert.equal(r.status,0,r.stderr);return r.stdout;};
function fixture(name){const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');let r=spawnSync('createdb',['-T',base,name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);const env={...process.env,PGDATABASE:name};
run(['-c',`set session_replication_role=replica;insert into auth.users(id) values('30000000-0000-4000-8000-000000000001');insert into public.app_allowlist(user_id,email,role,status) values('30000000-0000-4000-8000-000000000001','owner@report.test','owner','active');set session_replication_role=origin;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('40000000-0000-4000-8000-000000000001','Synthetic','synthetic',now(),now());
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) select ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','40000000-0000-4000-8000-000000000001','Synthetic'||n,'https://punchng.com/report-'||n,now(),lpad(n::text,64,'0') from generate_series(1,2)n;
insert into public.llm_days(wat_day) values((now() at time zone 'Africa/Lagos')::date);
insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values('60000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001',(now() at time zone 'Africa/Lagos')::date,'anthropic','claude-haiku-5-5','2026-12-05-reviewed',504000,'settled');
insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values('60000000-0000-4000-8000-000000000001',1,1,0,1,'fixture');
insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence) values('50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','Supply remains uncertain.','Headline evidence.','[]','["Macro"]','macro',0,4,1,.8);
select public.news_start_quality_pass('30000000-0000-4000-8000-000000000001');`],env);return env;}
const reserve=(finger='a',window='window')=>`select coalesce(public.forecast_reserve(repeat('${finger}',64),'${window}',jsonb_build_object('cutoff',clock_timestamp(),'sources',(select jsonb_agg(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'impact',t.impact,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at)) from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id),'signals','[]'::jsonb,'movers','[]'::jsonb,'knownSymbols','[]'::jsonb,'gaps','["Missing full signals"]'::jsonb,'houseRevision',0),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed')::text,'DENIED');`;
const parallel=(sql,env)=>new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',`begin;${sql}select pg_sleep(.1);commit;`],{env});let out='',err='';c.stdout.on('data',x=>out+=x);c.stderr.on('data',x=>err+=x);c.on('error',reject);c.on('exit',code=>code===0?resolve(out):reject(Error(err)));});
for(const same of [false,true])test(same?'report fingerprints and trigger leases permit exactly one paid attempt':'parallel report and tag admissions share one atomic cap',{skip:!enabled},async()=>{
 const name=`report_race_${process.pid}_${same?'same':'mixed'}_disposable`,env=fixture(name);try{
 if(!same)run(['-c','update public.llm_settings set daily_cap_micro=260000'],env);
 const tag=`select coalesce(public.llm_reserve_quality('50000000-0000-4000-8000-000000000002','anthropic','claude-haiku-5-5','2026-12-05-reviewed','rss-context-v2',null)::text,'DENIED');`;
 const results=await Promise.all([parallel(reserve(),env),parallel(same?reserve():tag,env)]);assert.equal(results.filter(x=>x.includes('DENIED')).length,1);
 const exposure=Number(run(['-At','-c','select committed_micro+reserved_micro from public.llm_days'],env).trim());assert.ok(exposure<=(same?3000000:260000));
 const rights=run(['-At','-c',`select has_function_privilege('anon','public.forecast_reserve(text,text,jsonb,text,text,text)','execute'),has_function_privilege('authenticated','public.forecast_settle(uuid,integer,integer,integer,text,jsonb)','execute'),has_table_privilege('service_role','public.forecast_reports','insert');`],env).trim();assert.equal(rights,'f|f|f');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});
test('report invalid content settles measured cost once, expired missing usage charges its original day and workload bounds remain',{skip:!enabled},()=>{
 const name=`report_settle_${process.pid}_disposable`,env=fixture(name);try{
 const id=run(['-At','-c',reserve()],env).trim();assert.match(id,/^[0-9a-f-]{36}$/);
 assert.equal(run(['-At','-c',`select maximum_micro from public.llm_reservations where id='${id}'`],env).trim(),'260000');
 assert.equal(run(['-At','-c',`select public.forecast_settle('${id}',1000,6000,0,'fake-provider',null);select count(*) from public.forecast_reports;select count(*) from public.llm_usage_ledger where reservation_id='${id}';select public.forecast_settle('${id}',1000,6000,0,'fake-provider',null);`],env).trim(),'f\n0\n1\nf');
 assert.equal(run(['-At','-c',reserve()],env).trim(),'DENIED');
 assert.equal(run(['-At','-c',"select count(*) from public.app_operational_alerts where kind='job_failed' and detail='Forecast output rejected: unclassified. No model text was retained.'"],env).trim(),'1');
 run(['-c',`update public.llm_days set committed_micro=0;update public.llm_settings set daily_cap_micro=10000000;`],env);
 const next=run(['-At','-c',reserve('b','next')],env).trim();run(['-c',`insert into public.llm_days(wat_day) values((now() at time zone 'Africa/Lagos')::date-1);update public.llm_days set reserved_micro=260000 where wat_day=(now() at time zone 'Africa/Lagos')::date-1;update public.llm_days set reserved_micro=0 where wat_day=(now() at time zone 'Africa/Lagos')::date;update public.llm_reservations set wat_day=(now() at time zone 'Africa/Lagos')::date-1,lease_expires_at=now()-interval '1 minute' where id='${next}';select public.llm_expire_uncertain();`],env);
 assert.match(run(['-At','-c',reserve('c','third')],env).trim(),/^[0-9a-f-]{36}$/);
 assert.equal(run(['-At','-c',`select settlement_basis from public.llm_usage_ledger where reservation_id='${next}'`],env).trim(),'settled_unverified_max');
 assert.equal(run(['-At','-c',`select committed_micro||'|'||reserved_micro from public.llm_days where wat_day=(now() at time zone 'Africa/Lagos')::date-1`],env).trim(),'260000|0');
 const invalid=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',"select public.llm_cost_micro('anthropic','claude-sonnet-5-5',1000,1601,0)"],{env,encoding:'utf8'});assert.notEqual(invalid.status,0);
 assert.equal(run(['-At','-c',"select count(*) from information_schema.tables where table_schema='public' and table_name in ('forecast_attempts','forecast_reports','forecast_job_status') and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relname=table_name and n.nspname='public' and c.relrowsecurity)"],env).trim(),'0');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('application and SQL validators agree on exact ticker tokens, Unicode currency/numerals and null schema',{skip:!enabled},()=>{
 const name=`report_parity_${process.pid}_disposable`,env=fixture(name);try{
 const snapshot={cutoff:'2026-11-29T12:00:00Z',sources:[{id:'news',headline:'CAPEX may change as oil supply shifts',summary:'Oil supply remains uncertain.',url:'https://example.test/story',sourceName:'Publisher',publishedAt:'2026-11-29T11:00:00Z',impact:4}],signals:[],knownSymbols:['CAP','ALPHA'],gaps:[],houseRevision:0};
 const content={headline:{text:'CAPEX remains dependent on oil supply.',evidence:['news']},...Object.fromEntries(['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'].map(s=>[s,[]]))};
 const sql=v=>"'"+JSON.stringify(v).replaceAll("'","''")+"'::jsonb";
 for(const text of ['CAPEX remains dependent on oil supply.','FAKECO will rise.','N1 is attractive.','Price reaches ¥500.', 'Price reaches Ⅳ.',null]){
  const value={...content,headline:{text,evidence:['news']}};let valid=true;try{validateReport(value,snapshot)}catch{valid=false;}
  assert.equal(run(['-At','-c',`select coalesce(public.forecast_validate(${sql(value)},${sql(snapshot)}),false)`],env).trim(),valid?'t':'f',String(text));
 }
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});
test('successful cited publication is atomic, frozen and append-only through privileged SQL',{skip:!enabled},()=>{
 const name=`report_publish_${process.pid}_disposable`,env=fixture(name);try{
 const id=run(['-At','-c',reserve()],env).trim();const source='50000000-0000-4000-8000-000000000001';const content={headline:{text:'Supply uncertainty remains a research risk.',evidence:[source]},...Object.fromEntries(['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'].map(s=>[s,[]]))};
 const json="'"+JSON.stringify(content).replaceAll("'","''")+"'::jsonb";
 assert.equal(run(['-At','-c',`select public.forecast_settle('${id}',1000,100,0,'measured-publish',${json});select count(*) from public.forecast_reports where snapshot->'sources'->0->>'id'='${source}';select count(*) from public.llm_usage_ledger where reservation_id='${id}';`],env).trim(),'t\n1\n1');
 for(const table of ['forecast_reports','forecast_attempts']){const mutation=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',`delete from public.${table}`],{env,encoding:'utf8'});assert.notEqual(mutation.status,0);assert.match(mutation.stderr,/Append-only/);}
 assert.equal(run(['-At','-c',reserve()],env).trim(),'DENIED');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('checked settlement records finite reasons and success resolves only attributable older Forecast failures',{skip:!enabled},()=>{
 const name=`report_repair_${process.pid}_disposable`,env=fixture(name);try{
 run(['-c',`insert into public.app_operational_alerts(kind,detail,created_at) values('job_failed','Forecast output failed validation or publication fencing. No model text was retained.',clock_timestamp()-interval '1 minute'),('job_failed','Unrelated job failure.',clock_timestamp()-interval '1 minute');`],env);
 const rejected=run(['-At','-c',reserve()],env).trim();
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked('${rejected}',1000,100,0,'measured-invalid',null,'json');select reason from public.forecast_attempt_diagnostics where reservation_id='${rejected}';select count(*) from public.forecast_reports;`],env).trim(),'f\njson\n0');
 assert.equal(run(['-At','-c',reserve()],env).trim(),'DENIED');
 const id=run(['-At','-c',reserve('b','recovery')],env).trim();
 // A new failure after admission must survive recovery, even with identical text.
 run(['-c',`insert into public.app_operational_alerts(kind,detail) values('job_failed','Forecast output failed validation or publication fencing. No model text was retained.');`],env);
 const source='50000000-0000-4000-8000-000000000001',content={headline:{text:'Supply uncertainty remains a research risk.',evidence:[source]},...Object.fromEntries(['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'].map(s=>[s,[]]))};
 const json="'"+JSON.stringify(content).replaceAll("'","''")+"'::jsonb";
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked('${id}',1000,100,0,'measured-publish',${json},null);select reason from public.forecast_attempt_diagnostics where reservation_id='${id}';select count(*) from public.forecast_reports;select count(*) from public.app_operational_alerts where resolved_at is not null;select count(*) from public.app_operational_alerts where resolved_at is null;`],env).trim(),'t\npublished\n1\n2\n2');
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked('${id}',1000,100,0,'measured-publish',${json},null);select count(*) from public.forecast_attempt_diagnostics where reservation_id='${id}';select count(*) from public.llm_usage_ledger where reservation_id='${id}';`],env).trim(),'f\n1\n1');
 const expired=run(['-At','-c',reserve('c','expired')],env).trim();run(['-c',`update public.llm_reservations set lease_expires_at=now()-interval '1 second' where id='${expired}'`],env);
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked('${expired}',1000,100,0,'measured-expired',${json},null);select reason from public.forecast_attempt_diagnostics where reservation_id='${expired}';select count(*) from public.forecast_reports;select count(*) from public.app_operational_alerts where resolved_at is not null;`],env).trim(),'f\npublication_fence\n1\n2');
 const invalid=run(['-At','-c',reserve('d','sql-invalid')],env).trim();
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked('${invalid}',1000,100,0,'measured-sql','{}'::jsonb,null);select reason from public.forecast_attempt_diagnostics where reservation_id='${invalid}';select count(*) from public.forecast_reports;select count(*) from public.app_operational_alerts where resolved_at is not null;`],env).trim(),'f\nsql_validation\n1\n2');
 assert.equal(run(['-At','-c',`select has_function_privilege('anon','public.forecast_settle_checked(uuid,integer,integer,integer,text,jsonb,text)','execute'),has_function_privilege('authenticated','public.forecast_settle_checked(uuid,integer,integer,integer,text,jsonb,text)','execute'),has_table_privilege('anon','public.forecast_attempt_diagnostics','select'),has_table_privilege('authenticated','public.forecast_attempt_diagnostics','select'),has_table_privilege('service_role','public.forecast_attempt_diagnostics','insert');select relrowsecurity from pg_class where oid='public.forecast_attempt_diagnostics'::regclass;`],env).trim(),'f|f|f|f|f\nt');
 const forbidden=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',`select public.forecast_settle_checked('${invalid}',1000,100,0,'measured-sql',null,'RAW_PRIVATE_DIAGNOSTIC')`],{env,encoding:'utf8'});assert.notEqual(forbidden.status,0);assert.doesNotMatch(forbidden.stderr,/RAW_PRIVATE_DIAGNOSTIC/);
 const mutation=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c','delete from public.forecast_attempt_diagnostics'],{env,encoding:'utf8'});assert.notEqual(mutation.status,0);assert.match(mutation.stderr,/Append-only/);
 assert.equal(run(['-At','-c',`select count(*) from public.forecast_attempt_diagnostics where reason not in ('json','published','publication_fence','sql_validation');select safety_paused from public.llm_settings;select reserved_micro from public.llm_days;`],env).trim(),'0\nf\n0');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('field diagnostics settle atomically, identify their input and reconcile on a later publication',{skip:!enabled},()=>{
 const name=`report_field_${process.pid}_disposable`,env=fixture(name);try{
 const id=run(['-At','-c',reserve()],env).trim();
 const malicious=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',`select public.forecast_settle_checked_field('${id}',1000,100,0,'measured-invalid',null,'text','bull[0].text;unsafe')`],{env,encoding:'utf8'});assert.notEqual(malicious.status,0);
 assert.equal(run(['-At','-c',`select state from public.llm_reservations where id='${id}';select count(*) from public.llm_usage_ledger where reservation_id='${id}';`],env).trim(),'reserved\n0');
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked_field('${id}',1000,100,0,'measured-invalid',null,'text','bull[0].text');select count(*) from public.forecast_attempt_diagnostics d join public.app_operational_alerts a on a.id=d.alert_id where d.reservation_id='${id}' and a.detail like '%field=bull[0].text%' and a.detail like '%reservation=${id}%';select count(*) from public.llm_usage_ledger where reservation_id='${id}';`],env).trim(),'f\n1\n1');
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked_field('${id}',1000,100,0,'measured-invalid',null,'text','bull[0].text');select count(*) from public.llm_usage_ledger where reservation_id='${id}';`],env).trim(),'f\n1');
 const next=run(['-At','-c',reserve('b','recovery')],env).trim(),source='50000000-0000-4000-8000-000000000001';
 const content={headline:{text:'Supply uncertainty remains a research risk.',evidence:[source]},...Object.fromEntries(['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'].map(s=>[s,[]]))};
 const json="'"+JSON.stringify(content).replaceAll("'","''")+"'::jsonb";
 assert.equal(run(['-At','-c',`select public.forecast_settle_checked_field('${next}',1000,100,0,'measured-publish',${json},null,null);select count(*) from public.forecast_attempt_diagnostics d join public.app_operational_alerts a on a.id=d.alert_id where d.reservation_id='${id}' and a.resolved_at is not null;`],env).trim(),'t\n1');
 assert.equal(run(['-At','-c',`select has_function_privilege('anon','public.forecast_settle_checked_field(uuid,integer,integer,integer,text,jsonb,text,text)','execute'),has_function_privilege('authenticated','public.forecast_settle_checked_field(uuid,integer,integer,integer,text,jsonb,text,text)','execute');`],env).trim(),'f|f');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('numeric diagnostics are bounded, atomic, idempotent and visible after a valid publication',{skip:!enabled},()=>{
 const name=`report_numeric_${process.pid}_disposable`,env=fixture(name);try{
  const id=run(['-At','-c',reserve()],env).trim(),source='50000000-0000-4000-8000-000000000001';
  const content={headline:{text:'Supply, demand, and prices remain uncertain.',evidence:[source]},...Object.fromEntries(['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'].map(s=>[s,[]]))};
  const longToken='9'.repeat(450);
  content.bull=[{text:'Research remains cautious. A value of 12.34567890123456789 appeared. Another value was 888.',evidence:[source]},{text:`Research remains cautious. A value of ${longToken} appeared.`,evidence:[source]},...Array.from({length:5},()=>({text:'Another supported claim.',evidence:[source]}))];
  const sanitized=sanitizeReportNumbers(content,{signals:[],sources:[],knownSymbols:[]});assert.deepEqual(sanitized.diagnostics,[{field:'bull[0].text',token:'12.34567890123456789'},{field:'bull[0].text',token:'888'},{field:'bull[1].text',token:longToken}]);
  const json="'"+JSON.stringify(sanitized.content).replaceAll("'","''")+"'::jsonb", diagnostics="'"+JSON.stringify(sanitized.diagnostics)+"'::jsonb";
  const bad=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',`select public.forecast_settle_checked_numeric('${id}',1000,100,0,'measured',${json},null,null,'[{"field":"bull[0].text","token":"unsafe text"}]')`],{env,encoding:'utf8'});assert.notEqual(bad.status,0);
  assert.equal(run(['-At','-c',`select state from public.llm_reservations where id='${id}';select count(*) from public.llm_usage_ledger where reservation_id='${id}'`],env).trim(),'reserved\n0');
  const call=`public.forecast_settle_checked_numeric('${id}',1000,100,0,'measured',${json},null,null,${diagnostics})`;
  assert.equal(run(['-At','-c',`select ${call};select count(*) from public.forecast_reports where reservation_id='${id}';select count(*) from public.app_operational_alerts where detail like '%field=bull[0].text; token=12.34567890123456789; reservation=${id}%' and resolved_at is not null;select count(*) from public.app_operational_alerts where detail like '%field=bull[0].text; token=888; reservation=${id}%' and resolved_at is not null;select count(*) from public.app_operational_alerts where detail like '%field=bull[1].text; token-part=1/2; token=${longToken.slice(0,300)}; reservation=${id}%';select count(*) from public.app_operational_alerts where detail like '%field=bull[1].text; token-part=2/2; token=${longToken.slice(300)}; reservation=${id}%';select count(*) from public.llm_usage_ledger where reservation_id='${id}';select ${call};select count(*) from public.app_operational_alerts where detail like '%field=bull[0].text; token=12.34567890123456789; reservation=${id}%';`],env).trim(),'t\n1\n1\n1\n1\n1\n1\nf\n1');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('many unsupported sentences settle measured usage and retain bounded claim diagnostics',{skip:!enabled},()=>{
 const name=`report_numeric_many_${process.pid}_disposable`,env=fixture(name);try{
  const id=run(['-At','-c',reserve()],env).trim(),source='50000000-0000-4000-8000-000000000001';
  const content={headline:{text:'Supply remains uncertain.',evidence:[source]},...Object.fromEntries(['whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'].map(s=>[s,[]]))};
  for(const section of ['whatChanged','bull','base','bear','risks'])content[section]=Array.from({length:8},()=>({text:'1. '.repeat(190),evidence:[source]}));
  let error;try{sanitizeReportNumbers(content,{signals:[],sources:[],knownSymbols:[]})}catch(e){error=e;}assert.equal(error.numericDiagnostics.length,7600);
  const diagnostics="'"+JSON.stringify(error.numericDiagnostics)+"'::jsonb";
  assert.equal(run(['-At','-c',`select public.forecast_settle_checked_numeric('${id}',1000,100,0,'measured-many',null,'text','whatChanged[0].text',${diagnostics});select count(*) from public.llm_usage_ledger where reservation_id='${id}';select state from public.llm_reservations where id='${id}';with chunks as (select substring(detail from 'field=([^;]+)') as field,substring(detail from 'tokens-part=([0-9]+)/')::integer as part,substring(detail from '; data=(.*); reservation=') as data from public.app_operational_alerts where detail like '%tokens-part=%; data=%; reservation=${id}%'),lists as (select field,string_agg(data,'' order by part)::jsonb as tokens from chunks group by field) select count(*)||'|'||sum(jsonb_array_length(tokens))||'|'||bool_and(not exists(select 1 from jsonb_array_elements(tokens) t where t<>'"1"'::jsonb)) from lists;select count(*)<200 from public.app_operational_alerts where detail like '%tokens-part=%; data=%; reservation=${id}%';select safety_paused from public.llm_settings;`],env).trim(),'f\n1\nsettled\n40|7600|true\nt\nf');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('bounded report reserves at most forty cents and rejects invented price changes',{skip:!enabled},()=>{
 const name=`report_bound_${process.pid}_disposable`,env=fixture(name);try{
  run(['-c',`insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','BOUND','NGN','Bounded test','Banking');insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',(now() at time zone 'Africa/Lagos')::date,true)on conflict(market,calendar_date)do update set is_trading_day=true;insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,change_pct,source_url)values('NGX','BOUND',(now() at time zone 'Africa/Lagos')::date,'NGN',100,1000,7.5,'https://example.test/source');insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values((now() at time zone 'Africa/Lagos')::date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char((now() at time zone 'Africa/Lagos')::date,'DD-MM-YYYY')||'.pdf',repeat('c',64),1,'[]');`],env);
  const query=change=>`select public.forecast_reserve(repeat('e',64),'bounded-check',jsonb_build_object('cutoff',clock_timestamp(),'sources',(select jsonb_agg(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'impact',t.impact,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at)) from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id),'signals',jsonb_build_array(jsonb_build_object('symbol','BOUND','eligible',false,'evidence','[]'::jsonb,'score',null,'levels',null,'tradeDate',(now() at time zone 'Africa/Lagos')::date,'price',100,'changePct',${change},'policyVersion','fixture','allowedActions','[]'::jsonb,'positionContext','[]'::jsonb)),'movers','[]'::jsonb,'knownSymbols',jsonb_build_array('BOUND'),'gaps','[]'::jsonb,'houseRevision',0),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');`;
  const bad=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',query(8.5)],{env,encoding:'utf8'});assert.notEqual(bad.status,0);assert.match(bad.stderr,/Unverified frozen price change/);
  const id=run(['-At','-c',query(7.5)],env).trim();assert.match(id,/^[0-9a-f-]{36}$/);
  assert.equal(run(['-At','-c',`select maximum_micro from public.llm_reservations where id='${id}'`],env).trim(),'260000');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('signal quote admission requires price import and session verification by snapshot cutoff',{skip:!enabled},()=>{
 for(const scenario of ['late-import','late-verification','fresh']){
  const name=`report_signal_${scenario.replaceAll('-','_')}_${process.pid}_disposable`,env=fixture(name);try{
   const imported=scenario==='late-import'?"clock_timestamp()+interval '1 hour'":"clock_timestamp()-interval '1 hour'",verified=scenario==='late-verification'?"clock_timestamp()+interval '1 hour'":"clock_timestamp()-interval '1 hour'";
   run(['-c',`insert into public.market_instruments(market,symbol,currency,name)values('NGX','QCHECK','NGN','Quote test');insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',(now() at time zone 'Africa/Lagos')::date,true)on conflict(market,calendar_date)do update set is_trading_day=true;insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,change_pct,source_url,imported_at)values('NGX','QCHECK',(now() at time zone 'Africa/Lagos')::date,'NGN',100,1000,7.5,'https://example.test/source',${imported});insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,verified_at,identities)values((now() at time zone 'Africa/Lagos')::date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char((now() at time zone 'Africa/Lagos')::date,'DD-MM-YYYY')||'.pdf',repeat('c',64),1,${verified},'[]');`],env);
   const query=price=>`select public.forecast_reserve(repeat('e',64),'signal-cutoff',jsonb_build_object('cutoff',clock_timestamp(),'sources',(select jsonb_agg(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'impact',t.impact,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at)) from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id),'signals',jsonb_build_array(jsonb_build_object('symbol','QCHECK','eligible',false,'evidence','[]'::jsonb,'score',null,'levels',null,'tradeDate',(now() at time zone 'Africa/Lagos')::date,'price',${price},'changePct',7.5,'policyVersion','fixture','allowedActions','[]'::jsonb,'positionContext','[]'::jsonb)),'movers','[]'::jsonb,'knownSymbols',jsonb_build_array('QCHECK'),'gaps','[]'::jsonb,'houseRevision',0),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');`;
   if(scenario==='fresh'){const invalid=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',query('null')],{env,encoding:'utf8'});assert.notEqual(invalid.status,0);assert.match(invalid.stderr,/Unverified frozen price change/);assert.match(run(['-At','-c',query(100)],env).trim(),/^[0-9a-f-]{36}$/);}else{const r=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',query(100)],{env,encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/Unverified frozen price/);assert.equal(run(['-At','-c',"select count(*) from public.llm_reservations where purpose='report'"],env).trim(),'0');}
  }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
 }
});

test('three separate scheduled windows can reserve once each under the shared cap',{skip:!enabled},()=>{
 const name=`report_windows_${process.pid}_disposable`,env=fixture(name);try{
  const ids=['a','b','c'].map((f,i)=>run(['-At','-c',reserve(f,'window-'+i)],env).trim());
  assert.ok(ids.every(id=>/^[0-9a-f-]{36}$/.test(id)));
  assert.equal(run(['-At','-c',"select count(*)||'|'||sum(maximum_micro) from public.llm_reservations where purpose='report'"],env).trim(),'3|780000');
  assert.equal(run(['-At','-c',reserve('d','window-1')],env).trim(),'DENIED');
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});

test('movers require a verified session and the exact stored close and change',{skip:!enabled},()=>{
 const name=`report_mover_${process.pid}_disposable`,env=fixture(name);try{
  run(['-c',`insert into public.market_instruments(market,symbol,currency,name) values('NGX','MOVE','NGN','Mover Fixture');insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,change_pct,source_url) values('NGX','MOVE',(select max(calendar_date) from public.market_calendar where market='NGX' and is_trading_day and calendar_date<=(now() at time zone 'Africa/Lagos')::date),'NGN',100,1000,7.5,'https://example.test/source');`],env);
  const query=(price,change,cutoff='clock_timestamp()')=>`select public.forecast_reserve(repeat('f',64),'mover-check',jsonb_build_object('cutoff',${cutoff},'sources',(select jsonb_agg(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'impact',t.impact,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at)) from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id),'signals','[]'::jsonb,'movers',jsonb_build_array(jsonb_build_object('symbol','MOVE','tradeDate',(select max(calendar_date) from public.market_calendar where market='NGX' and is_trading_day and calendar_date<=(now() at time zone 'Africa/Lagos')::date),'price',${price},'changePct',${change})),'knownSymbols',jsonb_build_array('MOVE'),'gaps','[]'::jsonb,'houseRevision',0),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');`;
  const denied=(price,change,cutoff)=>{const r=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',query(price,change,cutoff)],{env,encoding:'utf8'});assert.notEqual(r.status,0);assert.match(r.stderr,/Unverified mover/);};
  denied(100,7.5);
  run(['-c',`insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,verified_at,identities) values((select max(calendar_date) from public.market_calendar where market='NGX' and is_trading_day and calendar_date<=(now() at time zone 'Africa/Lagos')::date),'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char((select max(calendar_date) from public.market_calendar where market='NGX' and is_trading_day and calendar_date<=(now() at time zone 'Africa/Lagos')::date),'DD-MM-YYYY')||'.pdf',repeat('c',64),1,(select imported_at-interval '1 second' from public.market_eod_prices where market='NGX' and symbol='MOVE'),'[{"symbol":"MOVE","name":"Mover Fixture"}]');`],env);
  denied(101,7.5);denied(100,8.5);denied(100,7.5,"(select imported_at-interval '1 millisecond' from public.market_eod_prices where market='NGX' and symbol='MOVE')");assert.match(run(['-At','-c',query(100,7.5)],env).trim(),/^[0-9a-f-]{36}$/);
 }finally{const r=spawnSync('dropdb',[name],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);}
});
