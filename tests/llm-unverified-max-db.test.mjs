import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
const enabled=process.env.LLM_MAX_DISPOSABLE==='1';
const owner='31000000-0000-4000-8000-000000000001',member='31000000-0000-4000-8000-000000000002';
const article=n=>`51000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const reservation=n=>`61000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function cmd(command,args,env=process.env){const r=spawnSync(command,args,{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
const sql=(query,env)=>cmd('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',query],env);
function fixture(label){const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');const name=`llm_max_${label}_${process.pid}_disposable`;cmd('createdb',['-T',base,name]);const env={...process.env,PGDATABASE:name};
 sql(`insert into public.app_signup_permits(email)values('owner@max.synthetic.test'),('member@max.synthetic.test');insert into auth.users(id,email) values('${owner}','owner@max.synthetic.test'),('${member}','member@max.synthetic.test');insert into public.app_allowlist(user_id,email,role,status)values('${owner}','owner@max.synthetic.test','owner','active'),('${member}','member@max.synthetic.test','member','active');
 insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at)values('41000000-0000-4000-8000-000000000001','Synthetic','synthetic',now(),now());
 insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)select ('51000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','41000000-0000-4000-8000-000000000001','Synthetic'||n,'https://punchng.com/max-synthetic-'||n,now(),lpad(n::text,64,'0')from generate_series(1,8)n;
 select public.news_start_quality_pass('${owner}');insert into public.llm_days(wat_day)values((now()at time zone'Africa/Lagos')::date)on conflict do nothing;`,env);return{env,close:()=>cmd('dropdb',[name])};}
function reserve(env,n,{day=0,state='reserved',expired=false,purpose='tagging'}={}){const max=purpose==='report'?2060000:504000;
 sql(`insert into public.llm_days(wat_day)values((now()at time zone'Africa/Lagos')::date+${day})on conflict do nothing;
 insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state,lease_expires_at,purpose,max_output_tokens)values('${reservation(n)}',${purpose==='report'?'null':`'${article(n)}'`},(now()at time zone'Africa/Lagos')::date+${day},'anthropic','${purpose==='report'?'claude-sonnet-5-5':'claude-haiku-5-5'}','2026-12-05-reviewed',${max},'${state}',now()+interval '${expired?'-':'+'}1 minute','${purpose}',${purpose==='report'?6000:1600});
 update public.llm_days set reserved_micro=reserved_micro+${max} where wat_day=(now()at time zone'Africa/Lagos')::date+${day};`,env);return reservation(n);}
const admit=n=>`select coalesce(public.llm_reserve_quality('${article(n)}','anthropic','claude-haiku-5-5','2026-12-05-reviewed','rss-context-v2',null)::text,'DENIED');`;
function parallel(query,env){return new Promise((resolve,reject)=>{const child=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',query],{env});let out='',err='';child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);child.on('error',reject);child.on('exit',code=>code===0?resolve(out.trim()):reject(Error(err)));});}
const fails=(query,env)=>assert.notEqual(spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-c',query],{env,encoding:'utf8'}).status,0);

test('unknown billing charges its exact frozen maximum once, with NULL usage and immutable safe provenance',{skip:!enabled},()=>{const f=fixture('exact');try{const id=reserve(f.env,1);
 assert.equal(sql(`select public.llm_settle_unverified_max('${id}','timeout');select public.llm_settle_unverified_max('${id}','timeout');`,f.env),'t\nf');
 assert.equal(sql(`select cost_micro||'|'||settlement_basis||'|'||(input_tokens is null and output_tokens is null and cached_tokens is null and provider_request_id is null)||'|'||failure_reason from public.llm_usage_ledger where reservation_id='${id}';select committed_micro||'|'||reserved_micro||'|'||unverified_max_count from public.llm_days;select safety_paused from public.llm_settings;`,f.env),'504000|settled_unverified_max|true|timeout\n504000|0|1\nf');
 assert.equal(sql(`select public.llm_settle('${id}',100,100,0,'late-measured',null);select cost_micro from public.llm_usage_ledger where reservation_id='${id}';`,f.env),'f\n504000');
 fails(`update public.llm_usage_ledger set cost_micro=0 where reservation_id='${id}'`,f.env);fails(`select public.llm_settle_unverified_max('${id}','RAW_SECRET')`,f.env);
 const invalidMeasured=reserve(f.env,3);assert.equal(sql(`select public.llm_settle('${invalidMeasured}',100,100,0,'measured-invalid',null);select unverified_max_count from public.llm_days;select settlement_basis from public.llm_usage_ledger where reservation_id='${invalidMeasured}'`,f.env),'f\n1\nverified_actual');
 const report=reserve(f.env,2,{purpose:'report'});sql(`select public.llm_settle_unverified_max('${report}','stream')`,f.env);
 assert.equal(sql(`select public.forecast_settle_checked('${report}',100,100,0,'late-report','{}',null);select count(*)from public.forecast_reports;`,f.env),'f\n0');
 }finally{f.close();}});

test('the atomic third maximum charge blocks both workloads without overriding the shared three dollar cap',{skip:!enabled},async()=>{const f=fixture('threshold');try{for(let n=1;n<=3;n++)reserve(f.env,n);
 await Promise.all([1,2,3].map(n=>parallel(`begin;select public.llm_settle_unverified_max('${reservation(n)}','usage_missing');select pg_sleep(.05);commit;`,f.env)));
 assert.equal(sql(`select committed_micro||'|'||reserved_micro||'|'||unverified_max_count from public.llm_days;select public.llm_expire_uncertain();${admit(4)}select daily_cap_micro from public.llm_settings;`,f.env),'1512000|0|3\nt\nDENIED\n3000000');
 sql(`select public.llm_owner_set_cap('${owner}',3000000)`,f.env);assert.equal(sql(admit(4),f.env),'DENIED');
 assert.equal(sql(`select count(*)from public.app_operational_alerts where detail='Three unverified maximum charges occurred in the same WAT budget day. New LLM requests for that day are paused.'`,f.env),'1');
 }finally{f.close();}});

test('expired leases charge only their original day and yesterday third-event threshold never pauses today',{skip:!enabled},()=>{const f=fixture('rollover');try{for(let n=1;n<=3;n++)reserve(f.env,n,{day:-1,expired:true});
 assert.equal(sql(`select public.llm_expire_uncertain();select committed_micro||'|'||reserved_micro||'|'||unverified_max_count from public.llm_days where wat_day=(now()at time zone'Africa/Lagos')::date-1;select committed_micro||'|'||reserved_micro||'|'||unverified_max_count from public.llm_days where wat_day=(now()at time zone'Africa/Lagos')::date;`,f.env),'f\n1512000|0|3\n0|0|0');
 assert.match(sql(admit(4),f.env),/^[a-f0-9-]{36}$/);assert.equal(sql(`select count(*)from public.llm_usage_ledger where settlement_basis='settled_unverified_max' and failure_reason='expired'`,f.env),'3');
 }finally{f.close();}});

test('automatic accounting preserves independent pauses and old uncertainty; only active owner recovery resumes named legacy usage',{skip:!enabled},()=>{const f=fixture('owner');try{const old=reserve(f.env,1,{state:'uncertain',expired:true});sql(`update public.llm_settings set safety_paused=true;insert into public.app_operational_alerts(kind,detail)values('llm_cap','LLM usage is uncertain. Tagging is paused until owner reconciliation.'),('job_failed','Unrelated operational failure');`,f.env);
 fails(`select public.llm_settle_unverified_max('${old}','unknown')`,f.env);fails(`select public.llm_owner_recover_unverified_max('${member}','${old}','unknown')`,f.env);
 assert.equal(sql(`select public.llm_expire_uncertain();select state from public.llm_reservations where id='${old}'`,f.env),'t\nuncertain');
 const fresh=reserve(f.env,2,{expired:true});sql(`select public.llm_expire_uncertain()`,f.env);assert.equal(sql(`select safety_paused from public.llm_settings;select state from public.llm_reservations where id='${fresh}'`,f.env),'t\nsettled');
 assert.equal(sql(`select public.llm_owner_recover_unverified_max('${owner}','${old}','unknown');select public.llm_owner_recover_unverified_max('${owner}','${old}','unknown');select safety_paused from public.llm_settings;select count(*)from public.llm_owner_events where event='recover_unverified_max';select resolved_at is not null from public.app_operational_alerts where detail='LLM usage is uncertain. Tagging is paused until owner reconciliation.';select resolved_at is null from public.app_operational_alerts where detail='Unrelated operational failure';`,f.env),'t\nf\nf\n1\nt\nt');
 }finally{f.close();}});

test('actual and maximum settlement race to exactly one ledger row and never refund a maximum charge',{skip:!enabled},async()=>{const f=fixture('race');try{const id=reserve(f.env,1);
 await Promise.all([parallel(`begin;select public.llm_settle('${id}',100,100,0,'measured',null);select pg_sleep(.1);commit;`,f.env),parallel(`begin;select public.llm_settle_unverified_max('${id}','stream');select pg_sleep(.1);commit;`,f.env)]);
 const record=JSON.parse(sql(`select json_build_object('rows',(select count(*)from public.llm_usage_ledger where reservation_id='${id}'),'basis',(select settlement_basis from public.llm_usage_ledger where reservation_id='${id}'),'cost',(select cost_micro from public.llm_usage_ledger where reservation_id='${id}'),'committed',(select committed_micro from public.llm_days),'reserved',(select reserved_micro from public.llm_days),'events',(select unverified_max_count from public.llm_days))`,f.env));
 assert.equal(record.rows,1);assert.equal(record.reserved,0);assert.equal(record.cost,record.committed);assert.equal(record.events,record.basis==='verified_actual'?0:1);assert.equal(record.cost,record.basis==='verified_actual'?60:504000);
 }finally{f.close();}});

test('a bounded report and tag fit shared capacity and conservative RPC privileges remain closed',{skip:!enabled},()=>{const f=fixture('capacity');try{sql(`update public.llm_days set committed_micro=2200000`,f.env);
 sql(`insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state)values('${reservation(8)}','${article(8)}',(now()at time zone'Africa/Lagos')::date,'anthropic','claude-haiku-5-5','2026-12-05-reviewed',504000,'settled');insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id)values('${reservation(8)}',1,1,0,1,'synthetic');insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence)values('${article(8)}','${reservation(8)}','Supply uncertainty remains.','Synthetic evidence.','[]','["Macro"]','macro',0,4,1,.8);`,f.env);
 const report=`select coalesce(public.forecast_reserve(repeat('c',64),'capacity',jsonb_build_object('cutoff',clock_timestamp(),'sources',(select jsonb_agg(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at,'impact',t.impact))from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id),'signals','[]'::jsonb,'movers','[]'::jsonb,'knownSymbols','[]'::jsonb,'gaps','[]'::jsonb,'houseRevision',0),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed')::text,'DENIED');select paused from public.llm_days;`;
 assert.match(sql(report,f.env),/^[a-f0-9-]{36}\nf$/);assert.match(sql(admit(1),f.env),/^[a-f0-9-]{36}$/);
 assert.equal(sql(`select committed_micro+reserved_micro<=3000000 from public.llm_days;select bool_and(not has_function_privilege(role,'public.llm_settle_unverified_max(uuid,text)','execute') and not has_function_privilege(role,'public.llm_owner_recover_unverified_max(uuid,uuid,text)','execute') and not has_function_privilege(role,'public.llm_settle_unverified_max_internal(uuid,text,boolean)','execute'))from(values('anon'),('authenticated'),('ai_proposer'),('auto_approver'))v(role);select has_function_privilege('service_role','public.llm_settle_unverified_max_internal(uuid,text,boolean)','execute');`,f.env),'t\nt\nf');
 }finally{f.close();}});
