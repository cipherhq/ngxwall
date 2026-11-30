import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync,spawn} from 'node:child_process';
const enabled=process.env.NGX_CONTINUITY_DISPOSABLE==='1';
const owner='43000000-0000-4000-8000-000000000001',member='43000000-0000-4000-8000-000000000002',run='43000000-0000-4000-8000-000000000003';
const q=s=>`'${String(s).replaceAll("'","''")}'`;
const sha='a'.repeat(64),sharesSha='b'.repeat(64);
let serial=0;
function command(name,args,env=process.env){const r=spawnSync(name,args,{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
const sql=(s,env)=>command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',s],env);
const service=(s,env)=>sql(`set role service_role;${s}`,env);
function rejects(s,env,pattern){const r=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',s],{env,encoding:'utf8'});assert.notEqual(r.status,0);if(pattern)assert.match(r.stderr,pattern);}
function parallel(s,env){return new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-c',s],{env});let out='',err='';c.stdout.on('data',x=>out+=x);c.stderr.on('data',x=>err+=x);c.on('error',reject);c.on('close',code=>code===0?resolve(out.trim()):reject(Error(err)));});}
function holdOrder(env){
 const child=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env});let out='',err='';
 const ready=new Promise((resolve,reject)=>{child.stdout.on('data',x=>{out+=x;if(out.includes('ORDER_LOCK_HELD'))resolve();});child.stderr.on('data',x=>err+=x);child.on('error',reject);});
 const done=new Promise((resolve,reject)=>child.on('close',code=>code===0?resolve():reject(Error(err))));
 child.stdin.write("begin;\nselect pg_advisory_xact_lock(hashtextextended('ngx-history-order',0));\n\\echo ORDER_LOCK_HELD\n");
 return {ready,async release(){child.stdin.end('commit;\n\\q\n');await done;}};
}
async function waitingForOrder(tag,env){for(let n=0;n<40;n++){if(sql(`select exists(select 1 from pg_stat_activity where datname=current_database()and wait_event='advisory'and query like '%${tag}%')`,env)==='t')return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('The operation must wait on the shared ordering lock');}
const urls=date=>({summary:`https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${date.split('-').reverse().join('-')}.pdf`,shares:`https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20${date.split('-').reverse().join('-')}.pdf`});
function fixture({date='2026-09-04',symbol='CORNERST',historical='CORNERSTONE INSURANCE PLC',canonical='CORNERSTONE PLC',missing=false}={}) {
 const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Explicit disposable template required');
 const name=`ngx_continuity_${process.pid}_${++serial}_disposable`;command('createdb',['-T',base,name]);const env={...process.env,PGDATABASE:name};
 const identities=[{symbol,name:historical},{symbol:'SYNTHETIC',name:'SYNTHETIC PLC'}];
 const records=identities.map((x,i)=>({...x,market:'NGX',currency:'NGN',tradeDate:date,close:10+i,volume:2000,marketCap:1000000,open:null,high:null,low:null,changePct:null,sector:null}));
 const u=urls(date);
 sql(`insert into auth.users(id)values('${owner}'),('${member}');insert into public.app_allowlist(user_id,email,role,status)values('${owner}','continuity-owner@synthetic.test','owner','active'),('${member}','continuity-member@synthetic.test','member','active');
 update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
 insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX','${date}',true)on conflict(market,calendar_date)do update set is_trading_day=true;
 insert into public.market_history_run(id,authorized_by,cutoff_date,calendar_snapshot,holiday_snapshot)values('${run}','${owner}','2026-11-29','[]','[]');
 insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX',${q(symbol)},'NGN',${q(canonical)},'Insurance'),('NGX','SYNTHETIC','NGN','SYNTHETIC PLC','Banking')on conflict(market,symbol)do update set name=excluded.name,sector=excluded.sector;
 insert into public.market_document_cache(source_url,body_base64,body_sha256)values(${q(u.summary)},'JVBERi0=',${q(sha)}),(${q(u.shares)},'JVBERi0=',${q(sharesSha)});
 insert into public.market_historical_identities(report_date,source_url,body_sha256,identities)values('${date}',${q(u.shares)},${q(sharesSha)},${q(JSON.stringify(identities))}::jsonb);
 insert into public.market_history_targets(trade_date,run_id,status,step,summary_attempts,shares_attempts,summary_sha256,shares_date,reason)values('${date}','${run}','${missing?'missing':'pending'}','import',1,1,${q(sha)},'${date}',${missing?"'historical_conflict'":'null'});
 insert into public.market_import_runs(market,status,source_url)values('NGX','success','https://doclib.ngxgroup.com/synthetic-current');
 insert into public.app_operational_alerts(kind,detail,market_history_run_id)select 'job_failed','Synthetic historical identity conflict.','${run}' where ${missing};`,env);
 const recover=(actor=owner,rows=records,summaryHash=sha,sharesHash=sharesSha)=>`select public.market_history_recover_identity('${actor}','${date}',${q(JSON.stringify(rows))}::jsonb,${q(summaryHash)},${q(sharesHash)});`;
 const claim=()=>{const v=service('select row_to_json(t)from public.market_history_claim()t',env);return v?JSON.parse(v):null;};
 const commit=(token,rows=records)=>`select public.market_history_import('${date}','${token}',${q(JSON.stringify(rows))}::jsonb);`;
 return {env,date,identities,records,urls:u,recover,claim,commit,close:()=>command('dropdb',[name])};
}

test('exact reviewed name and bounded trade date import under service_role without current metadata or daily status changes',{skip:!enabled},()=>{
 const f=fixture();try{const before=sql('select count(*)from public.market_import_runs',f.env);const c=f.claim();assert.equal(service(f.commit(c.lease_token),f.env),'2');assert.equal(sql(`select row_count from public.market_verified_sessions where trade_date='${f.date}'`,f.env),'2');assert.equal(sql("select name||'|'||sector from public.market_instruments where symbol='CORNERST'",f.env),'CORNERSTONE PLC|Insurance');assert.equal(sql('select count(*)from public.market_import_runs',f.env),before);assert.equal(sql('select count(*)from public.market_ngx_request_history',f.env),'0');rejects(`set role service_role;${f.commit(c.lease_token)}`,f.env,/History lease expired/);}finally{f.close();}
});

test('date bounds, another symbol or near-match name cannot use the reviewed exception',{skip:!enabled},()=>{
 for(const options of [{date:'2026-09-03'},{date:'2026-11-26'},{symbol:'OTHER'},{historical:'CORNERSTONE INSURANCE PLC.'},{canonical:'CORNERSTONE HOLDINGS PLC'}]){const f=fixture(options);try{const c=f.claim();rejects(`set role service_role;${f.commit(c.lease_token)}`,f.env,/Unresolved historical issuer continuity/);assert.equal(sql(`select count(*)from public.market_eod_prices where trade_date='${f.date}'`,f.env),'0');assert.equal(sql(`select count(*)from public.market_verified_sessions where trade_date='${f.date}'`,f.env),'0');}finally{f.close();}}
});

test('explicit recovery preserves run, counters, source admissions and original failure audit exactly once',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  const runBefore=sql('select row_to_json(r)from public.market_history_run r',f.env);const dailyBefore=sql('select count(*)from public.market_import_runs',f.env);
  assert.equal(service(f.recover(),f.env),'t');assert.equal(service(f.recover(),f.env),'f');
  assert.equal(sql('select resolved_at is null from public.app_operational_alerts where market_history_run_id is not null',f.env),'t','requeue is not successful completion');
  assert.equal(sql(`select status||'|'||step||'|'||summary_attempts||'|'||shares_attempts from public.market_history_targets where trade_date='${f.date}'`,f.env),'pending|import|1|1');
  assert.equal(sql('select row_to_json(r)from public.market_history_run r',f.env),runBefore);assert.equal(sql('select count(*)from public.market_ngx_request_history',f.env),'0');
  assert.equal(sql('select previous_reason||\'|\'||summary_attempts||\'|\'||shares_attempts||\'|\'||jsonb_array_length(evidence)from public.market_history_identity_recoveries',f.env),'historical_conflict|1|1|1');
  const c=f.claim();assert.equal(service(f.commit(c.lease_token),f.env),'2');assert.equal(sql('select count(*)from public.market_import_runs',f.env),dailyBefore);assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'1');
  assert.equal(sql('select resolved_at is not null from public.app_operational_alerts where market_history_run_id is not null',f.env),'t');
  assert.equal(sql("select detail from public.app_operational_alerts where market_history_run_id is not null",f.env),'Synthetic historical identity conflict.','original alert remains retained');
 }finally{f.close();}
});

test('member, revoked owner and browser roles cannot recover or mutate evidence/audit',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  rejects(`set role service_role;${f.recover(member)}`,f.env,/Owner authorization required/);
  sql(`update public.app_allowlist set status='revoked'where user_id='${owner}'`,f.env);rejects(`set role service_role;${f.recover()}`,f.env,/Owner authorization required/);sql(`update public.app_allowlist set status='active'where user_id='${owner}'`,f.env);
  for(const role of ['anon','authenticated']){rejects(`set role ${role};${f.recover()}`,f.env,/permission denied/);for(const table of ['market_reviewed_name_continuity','market_history_identity_recoveries'])rejects(`set role ${role};select * from public.${table}`,f.env,/permission denied/);}
  assert.equal(service(f.recover(),f.env),'t');
  for(const table of ['market_reviewed_name_continuity','market_history_identity_recoveries']){rejects(`set role service_role;delete from public.${table}`,f.env,/permission denied/);rejects(`update public.${table} set ${table==='market_reviewed_name_continuity'?"note='changed'":"previous_reason='historical_conflict'"}`,f.env,/append-only/);}
  assert.equal(sql("select bool_and(relrowsecurity)from pg_class where oid in ('public.market_reviewed_name_continuity'::regclass,'public.market_history_identity_recoveries'::regclass)",f.env),'t');
 }finally{f.close();}
});

test('recovery rejects wrong hashes, changed cache, incomplete manifests and uncovered mismatches',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  assert.equal(service(f.recover(owner,f.records,'c'.repeat(64)),f.env),'f');assert.equal(service(f.recover(owner,f.records,sha,'c'.repeat(64)),f.env),'f');assert.equal(service(f.recover(owner,f.records.slice(0,1)),f.env),'f');
  const wrongName=f.records.map(x=>({...x,name:x.symbol==='CORNERST'?'OTHER PLC':x.name}));assert.equal(service(f.recover(owner,wrongName),f.env),'f');
  sql("update public.market_instruments set name='CHANGED SYNTHETIC PLC'where symbol='SYNTHETIC'",f.env);assert.equal(service(f.recover(),f.env),'f');sql("update public.market_instruments set name='SYNTHETIC PLC'where symbol='SYNTHETIC'",f.env);
  sql(`update public.market_document_cache set body_sha256=${q('c'.repeat(64))}where source_url=${q(f.urls.summary)}`,f.env);assert.equal(service(f.recover(),f.env),'f');
  assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'0');assert.equal(sql("select status from public.market_history_targets",f.env),'missing');
 }finally{f.close();}
});

test('cached recovery cannot reopen download steps, other failures, existing prices or exhausted documents',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  for(const reason of ['request_failed','identity_unresolved','invalid_document','attempts_exhausted','calendar_conflict']){sql(`update public.market_history_targets set reason=${q(reason)}`,f.env);assert.equal(service(f.recover(),f.env),'f');}
  sql("update public.market_history_targets set reason='historical_conflict',step='shares'",f.env);assert.equal(service(f.recover(),f.env),'f');sql("update public.market_history_targets set step='import'",f.env);
  sql(`insert into public.market_eod_prices(market,symbol,trade_date,currency,close,source_url)values('NGX','CORNERST','${f.date}','NGN',999,'https://doclib.ngxgroup.com/synthetic-conflict')`,f.env);assert.equal(service(f.recover(),f.env),'f');assert.equal(sql(`select close from public.market_eod_prices where trade_date='${f.date}' and symbol='CORNERST'`,f.env),'999.0000');assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'0');
 }finally{f.close();}
});

test('Stop blocks recovery, requeued import and source admission; expired import claims cannot commit',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  sql('select public.market_set_ngx_collection(false)',f.env);rejects(`set role service_role;${f.recover()}`,f.env,/Collection stopped/);assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'0');sql('select public.market_set_ngx_collection(true)',f.env);assert.equal(service(f.recover(),f.env),'t');const c=f.claim();
  assert.equal(service(`select public.market_history_begin_request('${f.date}','${c.lease_token}')`,f.env),'','import step cannot grant HTTP');
  sql('select public.market_set_ngx_collection(false)',f.env);rejects(`set role service_role;${f.commit(c.lease_token)}`,f.env,/Collection disabled/);sql(`select public.market_set_ngx_collection(true);update public.market_history_targets set expires_at=now()-interval'1 second'`,f.env);rejects(`set role service_role;${f.commit(c.lease_token)}`,f.env,/History lease expired/);assert.equal(sql(`select count(*)from public.market_eod_prices where trade_date='${f.date}'`,f.env),'0');
 }finally{f.close();}
});

test('concurrent recovery and import claims remain one-shot and cannot overtake the same date',{skip:!enabled},async()=>{
 const f=fixture({missing:true});try{
  const results=await Promise.all([parallel(`set role service_role;${f.recover()}`,f.env),parallel(`set role service_role;${f.recover()}`,f.env)]);assert.deepEqual(results.sort(),['f','t']);
  const claims=await Promise.all([parallel('set role service_role;select lease_token from public.market_history_claim()',f.env),parallel('set role service_role;select lease_token from public.market_history_claim()',f.env)]);assert.equal(claims.filter(Boolean).length,1);assert.equal(service(f.commit(claims.find(Boolean)),f.env),'2');assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'1');
 }finally{f.close();}
});

test('all prior complete-universe, unchanged source and conflicting-price protections still roll back atomically',{skip:!enabled},()=>{
 const f=fixture();try{const c=f.claim();rejects(`set role service_role;${f.commit(c.lease_token,f.records.slice(0,1))}`,f.env,/Incomplete universe/);sql(`update public.market_document_cache set body_sha256=${q('c'.repeat(64))}where source_url=${q(f.urls.summary)}`,f.env);rejects(`set role service_role;${f.commit(c.lease_token)}`,f.env,/Source evidence missing/);assert.equal(sql(`select count(*)from public.market_eod_prices where trade_date='${f.date}'`,f.env),'0');assert.equal(sql(`select count(*)from public.market_verified_sessions where trade_date='${f.date}'`,f.env),'0');}finally{f.close();}
});

test('a recovered date cannot resolve the run notice while any other frozen date remains unfinished or missing',{skip:!enabled},()=>{
 for(const status of ['pending','missing']){const f=fixture({missing:true});try{
  sql(`insert into public.market_history_targets(trade_date,run_id,status)values('2026-09-07','${run}',${q(status)})`,f.env);
  assert.equal(service(f.recover(),f.env),'t');const c=f.claim();assert.equal(service(f.commit(c.lease_token),f.env),'2');
  assert.equal(sql('select resolved_at is null from public.app_operational_alerts where market_history_run_id is not null',f.env),'t');
 }finally{f.close();}}
});

function prepareFinalVerifiedSkip(f,remainingStatus=null){
 sql(`insert into public.market_history_targets(trade_date,run_id,status)values('2026-09-07','${run}','pending');insert into public.app_operational_alerts(kind,detail)values('llm_cap','Synthetic unrelated cap notice.');`,f.env);
 assert.equal(service(f.recover(),f.env),'t');const c=f.claim();assert.equal(service(f.commit(c.lease_token),f.env),'2');
 assert.equal(sql('select resolved_at is null from public.app_operational_alerts where market_history_run_id is not null',f.env),'t');
 sql(`insert into public.market_eod_prices(market,symbol,trade_date,currency,close,source_url)values('NGX','SYNTHETIC','2026-09-07','NGN',10,${q(urls('2026-09-07').summary)});insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values('2026-09-07',${q(urls('2026-09-07').summary)},${q(sha)},1,'[{"symbol":"SYNTHETIC","name":"SYNTHETIC PLC"}]');`,f.env);
 if(remainingStatus)sql(`insert into public.market_history_targets(trade_date,run_id,status,lease_token,started_at,expires_at)values('2026-09-08','${run}',${q(remainingStatus)},'43000000-0000-4000-8000-000000000005',now()-interval'2 minutes',now()-interval'1 second')`,f.env);
}

test('the final direct verified skip resolves only its completed run notice and retains the original alert and recovery audit',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  prepareFinalVerifiedSkip(f);const before=sql("select id||'|'||detail||'|'||created_at from public.app_operational_alerts where market_history_run_id is not null",f.env);
  assert.equal(f.claim(),null);assert.equal(sql("select status||'|'||row_count from public.market_history_targets where trade_date='2026-09-07'",f.env),'skipped|1');
  assert.equal(sql("select count(*)from public.market_history_targets where run_id='"+run+"'and status not in('loaded','skipped')",f.env),'0');
  assert.equal(sql('select resolved_at is not null from public.app_operational_alerts where market_history_run_id is not null',f.env),'t');
  assert.equal(sql("select id||'|'||detail||'|'||created_at from public.app_operational_alerts where market_history_run_id is not null",f.env),before);
  assert.equal(sql("select resolved_at is null from public.app_operational_alerts where detail='Synthetic unrelated cap notice.'",f.env),'t');assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'1');
 }finally{f.close();}
});

test('a direct verified skip does not resolve its run notice while any target is pending, missing or an expired running claim',{skip:!enabled},()=>{
 for(const status of ['pending','missing','running']){const f=fixture({missing:true});try{
  prepareFinalVerifiedSkip(f,status);assert.equal(f.claim(),null);assert.equal(sql("select status from public.market_history_targets where trade_date='2026-09-07'",f.env),'skipped');
  assert.equal(sql('select resolved_at is null from public.app_operational_alerts where market_history_run_id is not null',f.env),'t');assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'1');
 }finally{f.close();}}
});

test('claim versus older recovery uses one ordering lock and a fresh post-lock target snapshot in both queue orders',{skip:!enabled},async()=>{
 for(const first of ['claim','recover']){const f=fixture({missing:true});let barrier;try{
  sql(`insert into public.market_history_targets(trade_date,run_id,status)values('2026-09-07','${run}','pending')`,f.env);
  barrier=holdOrder(f.env);await barrier.ready;
  const operations={claim:"set role service_role;select trade_date from public.market_history_claim();",recover:`set role service_role;${f.recover()}`};
  const second=first==='claim'?'recover':'claim';const firstTag=`continuity_${first}_first`;const secondTag=`continuity_${second}_second`;
  const a=parallel(`/*${firstTag}*/${operations[first]}`,f.env);await waitingForOrder(firstTag,f.env);
  const b=parallel(`/*${secondTag}*/${operations[second]}`,f.env);await waitingForOrder(secondTag,f.env);
  await barrier.release();barrier=null;const [left,right]=await Promise.all([a,b]);
  if(first==='claim'){assert.equal(left,'2026-09-07');assert.equal(right,'f');assert.equal(sql(`select status from public.market_history_targets where trade_date='${f.date}'`,f.env),'missing');}
  else{assert.equal(left,'t');assert.equal(right,f.date,'claim must see the earlier recovered date committed after it began waiting');}
  assert.equal(sql("select count(*)from public.market_history_targets where status='running'and expires_at>clock_timestamp()",f.env),'1');
 }finally{if(barrier)await barrier.release();f.close();}}
});

test('recovery defers a live later lease but an expired later lease does not prevent reclaiming the earliest date',{skip:!enabled},()=>{
 const f=fixture({missing:true});try{
  sql(`insert into public.market_history_targets(trade_date,run_id,status,lease_token,started_at,expires_at)values('2026-09-07','${run}','running','43000000-0000-4000-8000-000000000004',now(),now()+interval'90 seconds')`,f.env);
  assert.equal(service(f.recover(),f.env),'f');assert.equal(sql('select count(*)from public.market_history_identity_recoveries',f.env),'0');
  sql("update public.market_history_targets set expires_at=now()-interval'1 second'where trade_date='2026-09-07'",f.env);
  assert.equal(service(f.recover(),f.env),'t');const c=f.claim();assert.equal(c.trade_date,f.date);assert.equal(service(f.commit(c.lease_token),f.env),'2');
 }finally{f.close();}
});
