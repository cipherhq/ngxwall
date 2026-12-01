import{seedPublicationGrant}from'./fixtures/publication-grant-db.mjs';
import test from'node:test';import assert from'node:assert/strict';import{spawn,spawnSync}from'node:child_process';import{readFileSync}from'node:fs';import{createHash}from'node:crypto';
const enabled=process.env.NGX_RECOVERY_DISPOSABLE==='1';
const owner='65000000-0000-4000-8000-000000000001',member='65000000-0000-4000-8000-000000000002';
const oldRun='65000000-0000-4000-8000-000000000003',octSha='1014221e9edd35527d1cdf804aaa081b14adad2b1e0d5b595a457f50c8ed680c';
const q=s=>"'"+String(s).replaceAll("'","''")+"'";let serial=0;
function cmd(bin,args,env=process.env,input){const r=spawnSync(bin,args,{env,input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
const sql=(s,env)=>cmd('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],env,s);
const rejects=(s,env,re)=>{const r=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env,input:s,encoding:'utf8'});assert.notEqual(r.status,0);if(re)assert.match(r.stderr,re);};
function parallel(s,env){return new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env});let out='',err='';c.stdout.on('data',v=>out+=v);c.stderr.on('data',v=>err+=v);c.on('error',reject);c.on('exit',code=>code===0?resolve(out.trim()):reject(Error(err)));c.stdin.end(s);});}
const migration=readFileSync(new URL('../supabase/migrations/20261130201112_bounded_history_recovery.sql',import.meta.url),'utf8');
function fixture(){
 const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Explicit disposable template required');
 const name=`ngx_recovery_b_${process.pid}_${++serial}_disposable`;cmd('createdb',['-T',base,name]);const env={...process.env,PGDATABASE:name};
 try{
  if(sql("select to_regclass('public.news_publisher_verifications')is not null",env)!=='t')sql(readFileSync(new URL('../supabase/migrations/20261130195055_publisher_identity_evidence.sql',import.meta.url),'utf8'),env);if(sql("select to_regclass('public.market_recovery_run')is not null",env)!=='t')sql(migration,env);
  sql(`insert into public.app_signup_permits(email)values('recovery-owner@synthetic.test'),('recovery-member@synthetic.test');insert into auth.users(id,email)values('${owner}','recovery-owner@synthetic.test'),('${member}','recovery-member@synthetic.test');insert into public.app_allowlist(user_id,email,role,status)values('${owner}','recovery-owner@synthetic.test','owner','active'),('${member}','recovery-member@synthetic.test','member','active');update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';insert into public.market_history_run(id,authorized_by,cutoff_date,calendar_snapshot,holiday_snapshot)values('${oldRun}','${owner}','2026-11-27','[]','[]');insert into public.market_history_targets(trade_date,run_id,status,step,summary_attempts,shares_attempts,reason,summary_sha256)values('2026-10-30','${oldRun}','missing','shares',1,3,'request_failed','${octSha}'),('2026-11-05','${oldRun}','missing','summary',3,0,'request_failed',null),('2026-11-09','${oldRun}','missing','summary',3,0,'request_failed',null);`,env);
  // Local synthetic policy body; no HTTP source or paid provider is contacted.
  const body=Buffer.from('User-agent: *\nAllow: /\n'),sha=createHash('sha256').update(body).digest('hex');
  sql(`insert into public.market_ngx_policy_cache(body_base64,body_sha256,not_published)values('${body.toString('base64')}','${sha}',false);insert into public.market_ngx_policy_jobs(policy_date,status,expires_at,body_sha256,not_published)values((clock_timestamp()at time zone'Africa/Lagos')::date,'ready',clock_timestamp()+interval'90 seconds','${sha}',false);`,env);
  return{env,policySha:sha,close:()=>cmd('dropdb',[name])};
 }catch(e){cmd('dropdb',[name]);throw e;}
}
function dailyPermit(f){const d=sql("select case when to_regclass('public.market_publication_checks')is null then date'2025-11-27'else(clock_timestamp()at time zone'Africa/Lagos')::date end",f.env);const token=sql(`select public.market_claim_scheduler_slot('${d}','16:30')`,f.env);seedPublicationGrant(sql,f.env,d,'16:30');return sql(`select public.market_begin_ngx_request('${d}','16:30','${token}')`,f.env);}
const start=f=>sql(`set role service_role;select public.market_recovery_start('${owner}');`,f.env);
const claim=f=>{const s=sql('set role service_role;select row_to_json(x)from public.market_recovery_claim()x;',f.env);return s?JSON.parse(s):null;};
const advance=(f,c,args='null,null,null')=>sql(`set role service_role;select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}',${args});`,f.env);
const fail=(f,c,why)=>advance(f,c,`null,null,${q(why)}`);
function skipOct(f){start(f);let c=claim(f);assert.equal(c.trade_date,'2026-10-30');assert.equal(fail(f,c,'cached_summary_invalid'),'t');return claim(f);}
const url=(date,kind)=>`https://doclib.ngxgroup.com/DownloadsContent/${kind==='shares'?'SHARES%20OUTSTANDING':'DAILY%20SUMMARY'}%20FOR%20${date.slice(8)}-${date.slice(5,7)}-${date.slice(0,4)}.pdf`;
function permit(f,c){return sql(`set role service_role;select public.market_recovery_begin_request('${c.trade_date}','${c.lease_token}');`,f.env);}
function bind(f,id){const p=JSON.parse(sql(`select row_to_json(p)from(select trade_date,coalesce(history_step,'summary')as kind from public.market_ngx_request_permits where id='${id}')p`,f.env));sql(`set role service_role;select public.market_bind_ngx_policy('${id}',${q(url(p.trade_date,p.kind))},'${f.policySha}',true);`,f.env);}

const admit=(f,id)=>sql(`set role service_role;select public.market_admit_ngx_request('${id}');`,f.env);
const end=(f,id)=>sql(`set role service_role;select public.market_end_ngx_request('${id}');`,f.env);
const oldSnapshot=f=>sql('select jsonb_agg(to_jsonb(t)order by trade_date)from public.market_history_targets t;',f.env);
function cache(f,date,kind,body){const b=Buffer.from(body),sha=createHash('sha256').update(b).digest('hex');sql(`insert into public.market_document_cache(source_url,body_base64,body_sha256)values(${q(url(date,kind))},'${b.toString('base64')}','${sha}');`,f.env);return sha;}
const identities=[{name:'SYNTHETIC ALPHA PLC',symbol:'ALPHA'},{name:'SYNTHETIC BETA REIT',symbol:'BETAREIT'}];
const records=date=>identities.map((x,i)=>({market:'NGX',currency:'NGN',symbol:x.symbol,name:x.name,sector:null,tradeDate:date,close:10+i,open:null,high:null,low:null,volume:100000+i,changePct:null,marketCap:10000000+i}));
function readyImport(f){let c=skipOct(f);const s=cache(f,c.trade_date,'summary','%PDF-synthetic-summary'),h=cache(f,c.trade_date,'shares','%PDF-synthetic-shares');advance(f,c,q(s));sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05';",f.env);c=claim(f);advance(f,c,`${q(h)},${q(JSON.stringify(identities))}::jsonb,null`);sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05';",f.env);return claim(f);}
const commit=(c)=>`select public.market_recovery_import('${c.trade_date}','${c.lease_token}',${q(JSON.stringify(records(c.trade_date)))}::jsonb);`;

test('migration stays disabled; exact immutable5-target authorization, owner activation idempotency, old exhausted rows and closed grants',{skip:!enabled},()=>{const f=fixture();try{
 assert.equal(claim(f),null);assert.equal(sql('select activated_at is null from public.market_recovery_run',f.env),'t');assert.equal(sql('select count(*)from public.market_recovery_documents',f.env),'5');const before=oldSnapshot(f);
 rejects(`set role service_role;select public.market_recovery_start('${member}');`,f.env,/Owner/);const id=start(f);assert.equal(start(f),id);assert.equal(oldSnapshot(f),before);
 rejects("update public.market_recovery_run set activated_at=clock_timestamp();",f.env,/Frozen/);rejects("insert into public.market_recovery_dates(trade_date)values('2026-11-06');",f.env);rejects(`insert into public.market_recovery_documents(trade_date,document,source_url)values('2026-10-30','summary',${q(url('2026-10-30','summary'))});`,f.env);rejects("update public.market_recovery_documents set source_url='https://other.test/file';",f.env,/Frozen/);
 for(const table of ['market_recovery_run','market_recovery_dates','market_recovery_documents','market_recovery_attempts','market_recovery_results']){
  assert.equal(sql(`select relrowsecurity from pg_class where oid='public.${table}'::regclass`,f.env),'t');
  for(const role of ['anon','authenticated'])rejects(`set role ${role};select *from public.${table};`,f.env,/permission denied/);
  assert.equal(sql(`select has_table_privilege('service_role','public.${table}','INSERT,UPDATE,DELETE,TRUNCATE')`,f.env),'f');
 }
 for(const signature of ['market_admit_ngx_request_before_recovery(uuid)','market_admit_ngx_document_before_recovery(uuid,text)','market_put_ngx_document_before_recovery(uuid,text,text,text,text,text)','market_set_ngx_collection_before_recovery(boolean)','market_recovery_live(date,uuid)','market_ngx_throttle_before_recovery(uuid,integer)'])assert.equal(sql(`select has_function_privilege('service_role','public.${signature}','execute')`,f.env),'f');
 for(const role of ['anon','authenticated','ai_proposer','auto_approver'])rejects(`set role ${role};select public.market_recovery_claim();`,f.env,/permission denied/);
 }finally{f.close();}});
test('earliest cached-only dependency fails without an Oct30 summary allowance; no later-date overtaking lease or backoff',{skip:!enabled},async()=>{const f=fixture();try{
 start(f);const both=await Promise.all([parallel('select row_to_json(x)from public.market_recovery_claim()x;',f.env),parallel('select row_to_json(x)from public.market_recovery_claim()x;',f.env)]);assert.equal(both.filter(Boolean).length,1);const c=JSON.parse(both.find(Boolean));assert.equal(c.trade_date,'2026-10-30');assert.equal(permit(f,c),'');assert.equal(claim(f),null);fail(f,c,'deferred');sql("update public.market_recovery_dates set due_at=clock_timestamp()+interval'1 hour'where trade_date='2026-10-30';",f.env);assert.equal(claim(f),null);sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-10-30';",f.env);const next=claim(f);fail(f,next,'cached_summary_invalid');assert.equal(claim(f).trade_date,'2026-11-05');assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'0');assert.equal(sql('select count(*)from public.market_ngx_request_history',f.env),'0');
 }finally{f.close();}});
test('recovery and unchanged daily admission race under globaloneflight10s; Stop and revision fence late cache/checkpoint/import',{skip:!enabled},async()=>{const f=fixture();try{
 const c=skipOct(f),r=permit(f,c);bind(f,r);const daily=dailyPermit(f);bind(f,daily);
 const grants=await Promise.all([parallel(`select public.market_admit_ngx_request('${r}');`,f.env),parallel(`select public.market_admit_ngx_request('${daily}');`,f.env)]);assert.equal(grants.filter(Boolean).length,1);const winner=grants.find(Boolean),loser=winner===r?daily:r;assert.equal(admit(f,loser),'');end(f,winner);assert.equal(admit(f,loser),'');sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds';",f.env);assert.equal(admit(f,loser),loser);
 sql('select public.market_set_ngx_collection(false);',f.env);assert.equal(admit(f,r),'');rejects(`select public.market_put_ngx_document('${r}',${q(url(c.trade_date,c.step))},'JVBERi0=','${'0'.repeat(64)}',null,null);`,f.env,/stopped|disabled|expired/);rejects(`select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}',null,null,'deferred');`,f.env,/stopped/);
 end(f,loser);sql('select public.market_set_ngx_collection(true);',f.env);rejects(`select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}',null,null,'deferred');`,f.env,/expired/);sql("update public.market_recovery_dates set expires_at=clock_timestamp()-interval'1 second';",f.env);const reclaimed=claim(f);assert.notEqual(reclaimed.lease_token,c.lease_token);rejects(`select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}',null,null,'deferred');`,f.env,/expired/);
 }finally{f.close();}});
test('missing policy denies free attempts; admitted crashes stay consumed and exhaustthree without allowance reset',{skip:!enabled},()=>{const f=fixture();try{
 let c=skipOct(f),p=permit(f,c);assert.equal(admit(f,p),'');assert.equal(sql('select sum(attempts)from public.market_recovery_documents',f.env),'0');end(f,p);
 for(let n=1;n<=3;n++){
  p=permit(f,c);bind(f,p);sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds';",f.env);assert.equal(admit(f,p),p);assert.equal(sql("select attempts from public.market_recovery_documents where trade_date='2026-11-05'and document='summary'",f.env),String(n));
  sql(`update public.market_ngx_request_permits set expires_at=clock_timestamp()-interval'1 second'where id='${p}';update public.market_recovery_dates set expires_at=clock_timestamp()-interval'1 second'where trade_date='${c.trade_date}';`,f.env);const next=claim(f);if(n<3){assert.notEqual(next.lease_token,c.lease_token);c=next;}else assert.equal(next,null);
 }
 assert.equal(sql("select status||'|'||reason from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'missing|attempts_exhausted');assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'3');const before=sql('select jsonb_agg(to_jsonb(d)order by trade_date,document)from public.market_recovery_documents d',f.env);start(f);assert.equal(sql('select jsonb_agg(to_jsonb(d)order by trade_date,document)from public.market_recovery_documents d',f.env),before);rejects('update public.market_recovery_documents set attempts=0;',f.env,/Frozen/);rejects('delete from public.market_recovery_attempts;',f.env,/append only/);rejects('truncate public.market_recovery_attempts;',f.env,/append only/);
 }finally{f.close();}});
test('complete import atomically preserves old attempts/currentdaily/canonicalmetadata, exact repeat and conflicting rows fail safely',{skip:!enabled},()=>{const f=fixture();try{
 const before=oldSnapshot(f),c=readyImport(f);sql("insert into public.market_import_runs(market,status,source_url)values('NGX','failed','https://synthetic.test/latest');",f.env);const daily=sql('select jsonb_agg(to_jsonb(r))from public.market_import_runs r',f.env);
 rejects(`begin;${commit(c)}select 1/0;commit;`,f.env,/division by zero/);assert.equal(sql('select count(*)from public.market_verified_sessions',f.env),'0');assert.equal(sql("select count(*)from public.market_eod_prices where trade_date='2026-11-05'",f.env),'0');assert.equal(sql('set role service_role;'+commit(c),f.env),'2');assert.equal(oldSnapshot(f),before);assert.equal(sql('select jsonb_agg(to_jsonb(r))from public.market_import_runs r',f.env),daily);assert.equal(sql("select row_count||'|'||length(row_set_sha256)from public.market_recovery_results where trade_date='2026-11-05'",f.env),'2|64');assert.equal(sql("select count(*)from public.market_eod_prices where trade_date='2026-11-05'and open is null and high is null and low is null",f.env),'2');rejects(commit(c),f.env,/expired/);rejects('update public.market_recovery_results set row_count=1;',f.env,/append only/);
 }finally{f.close();}const g=fixture();try{const c=readyImport(g);sql("insert into public.market_instruments(market,symbol,currency,name)values('NGX','ALPHA','NGN','SYNTHETIC ALPHA PLC');insert into public.market_eod_prices(market,symbol,currency,trade_date,close,source_url)values('NGX','ALPHA','NGN','2026-11-05',999,'https://synthetic.test/conflict');",g.env);rejects(commit(c),g.env,/Conflicting historical price/);assert.equal(sql('select count(*)from public.market_verified_sessions',g.env),'0');assert.equal(sql("select count(*)from public.market_eod_prices where trade_date='2026-11-05'",g.env),'1');assert.equal(sql('select count(*)from public.market_recovery_results where status=\'verified\'',g.env),'0');}finally{g.close();}});
test('partial universe, changedcache, calendar conflict and stale import cannot create a verifiedsession',{skip:!enabled},()=>{const f=fixture();try{const c=readyImport(f);rejects(`select public.market_recovery_import('${c.trade_date}','${c.lease_token}',${q(JSON.stringify(records(c.trade_date).slice(1)))}::jsonb);`,f.env,/Incomplete/);sql("update public.market_document_cache set body_base64='JVBERi0='where source_url like'%DAILY%';",f.env);rejects(commit(c),f.env,/Source evidence missing/);assert.equal(sql('select count(*)from public.market_verified_sessions',f.env),'0');}finally{f.close();}const g=fixture();try{const c=readyImport(g);sql("update public.market_calendar set is_trading_day=false where market='NGX'and calendar_date='2026-11-05';",g.env);rejects(commit(c),g.env,/Calendar conflict/);sql("update public.market_recovery_dates set expires_at=clock_timestamp()-interval'1 second'where trade_date='2026-11-05';",g.env);rejects(commit(c),g.env,/expired/);}finally{g.close();}});
test('five fixed document budgets admit exactly15 lifetime starts at most; no restart or sixth target',{skip:!enabled},()=>{const f=fixture();try{
 start(f);
 // Synthetic staging only: bypass this test's unavailable real Oct30 PDF to
 // exercise all five admission budgets. It is NOT parser/real-cache proof.
 sql("update public.market_recovery_dates set step='shares'where trade_date='2026-10-30';",f.env);
 const expected=[['2026-10-30','shares'],['2026-11-05','summary'],['2026-11-05','shares'],['2026-11-09','summary'],['2026-11-09','shares']];
 for(const[date,kind]of expected){
  for(let n=1;n<=3;n++){
   sql(`update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='${date}';update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds';`,f.env);
   const c=claim(f);assert.equal(c.trade_date,date);assert.equal(c.step,kind);const p=permit(f,c);bind(f,p);assert.equal(admit(f,p),p);assert.equal(admit(f,p),'');end(f,p);
   if(n===3&&kind==='summary'){const sha=cache(f,date,kind,'%PDF-synthetic-budget-summary');advance(f,c,q(sha));}else fail(f,c,'request_failed');
  }
 }
 assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'15');assert.equal(sql('select sum(attempts)from public.market_recovery_documents',f.env),'15');assert.equal(claim(f),null);start(f);assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'15');
 assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='recovery'",f.env),'15');assert.equal(sql('select count(*)from public.market_recovery_results',f.env),'3');
 }finally{f.close();}});
test('allthree actual dates repair only supported20/50 windows; annual and issuer-specific missinginputs remain unavailable',{skip:!enabled},()=>{const f=fixture();try{sql(readFileSync(new URL('../supabase/tests/history_recovery_metrics.sql',import.meta.url),'utf8'),f.env);}finally{f.close();}});

// Real concurrent PostgreSQL sessions. The test waits for observed row/unique-key
// lock contention, never assumes that an arbitrary sleep means a lock was held.
function sqlSession(f,name){
 const child=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:{...f.env,PGAPPNAME:name}});let output='',errors='',exited=false;
 child.stdout.on('data',v=>{output+=v;});child.stderr.on('data',v=>{errors+=v;});
 const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',code=>{exited=true;resolve({code,output,errors});});});
 return{child,name,done,write:s=>child.stdin.write(s+'\n'),end:s=>child.stdin.end(s+'\n'),get output(){return output;},get exited(){return exited;},stop:async()=>{if(!exited)child.kill('SIGTERM');await done;}};
}
async function waitDatabaseEvidence(f,session,predicate,message){
 const deadline=Date.now()+5000;
 while(Date.now()<deadline){
  if(predicate())return;
  if(session.exited)assert.fail(`${message}: session exited before database evidence: ${JSON.stringify(await session.done)}`);
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 assert.fail(message+' (no qualifying database evidence within five seconds)');
}
const observedLock=(f,s)=>sql(`select exists(select 1 from pg_stat_activity where datname=current_database()and application_name=${q(s.name)}and wait_event_type='Lock');`,f.env)==='t';
test('calendar edit before import lock commits first and recovery rejects frozen-calendar drift with zero publication',{skip:!enabled},async()=>{
 const f=fixture(),sessions=[];try{
  const c=readyImport(f),before=oldSnapshot(f),editor=sqlSession(f,`recovery_calendar_first_${process.pid}`);sessions.push(editor);
  editor.write("begin;set role service_role;select public.market_set_holiday('2026-11-05',true,'Synthetic edit before recovery calendar lock');select 'EDIT_HELD';");
  await waitDatabaseEvidence(f,editor,()=>editor.output.includes('EDIT_HELD'),'Owner holiday edit must hold its uncommitted calendar row');
  const importer=sqlSession(f,`recovery_import_waits_calendar_${process.pid}`);sessions.push(importer);importer.end('set role service_role;'+commit(c));
  await waitDatabaseEvidence(f,importer,()=>observedLock(f,importer),'Recovery import must wait on the uncommitted owner calendar row');
  editor.end('commit;');assert.equal((await editor.done).code,0);
  const imported=await importer.done;assert.notEqual(imported.code,0);assert.match(imported.errors,/Calendar conflict/);
  assert.equal(sql("select is_trading_day from public.market_calendar where market='NGX'and calendar_date='2026-11-05'",f.env),'f');
  assert.equal(sql("select count(*)from public.market_eod_prices where trade_date='2026-11-05'",f.env),'0');assert.equal(sql("select count(*)from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'0');assert.equal(sql("select count(*)from public.market_recovery_results where trade_date='2026-11-05'",f.env),'0');assert.equal(oldSnapshot(f),before);
 }finally{for(const session of sessions)await session.stop();f.close();}
});
test('calendar edit during blocked import waits for publication transaction, then linearizes after it',{skip:!enabled},async()=>{
 const f=fixture(),sessions=[];try{
  const c=readyImport(f),before=oldSnapshot(f),blocker=sqlSession(f,`recovery_unique_blocker_${process.pid}`);sessions.push(blocker);
  blocker.write("begin;insert into public.market_instruments(market,symbol,currency,name)values('NGX','ALPHA','NGN','SYNTHETIC ALPHA PLC');select 'UNIQUE_HELD';");
  await waitDatabaseEvidence(f,blocker,()=>blocker.output.includes('UNIQUE_HELD'),'Synthetic instrument insertion must remain uncommitted');
  const importer=sqlSession(f,`recovery_import_holds_calendar_${process.pid}`);sessions.push(importer);importer.end('set role service_role;'+commit(c));
  await waitDatabaseEvidence(f,importer,()=>observedLock(f,importer),'Recovery import must reach the controlled instrument uniqueness wait');
  const editor=sqlSession(f,`recovery_calendar_waits_import_${process.pid}`);sessions.push(editor);editor.end("set role service_role;select public.market_set_holiday('2026-11-05',true,'Synthetic edit during blocked recovery publication');");
  await waitDatabaseEvidence(f,editor,()=>observedLock(f,editor),'Concurrent owner holiday edit must wait on recovery calendar FOR SHARE');
  assert.equal(observedLock(f,importer),true);assert.equal(sql("select is_trading_day from public.market_calendar where market='NGX'and calendar_date='2026-11-05'",f.env),'t');assert.equal(sql("select count(*)from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'0');
  blocker.end('commit;');assert.equal((await blocker.done).code,0);
  const imported=await importer.done;assert.equal(imported.code,0,imported.errors);assert.equal(imported.output.trim(),'2');const edited=await editor.done;assert.equal(edited.code,0,edited.errors);
  assert.equal(sql("select row_count from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'2');assert.equal(sql("select status from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'verified');assert.equal(sql("select is_trading_day from public.market_calendar where market='NGX'and calendar_date='2026-11-05'",f.env),'f');assert.equal(oldSnapshot(f),before);
 }finally{for(const session of sessions)await session.stop();f.close();}
});
test('recovery429 saves exact sharedRetryAfter and nextdue; daily/history/recovery cannot admit until cooldown expires',{skip:!enabled},()=>{const f=fixture();try{
 const c=skipOct(f),p=permit(f,c);bind(f,p);assert.equal(admit(f,p),p);
 const before=sql('select clock_timestamp()',f.env);
 assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',600);`,f.env),'t');
 assert.equal(sql(`select cooldown_until>=${q(before)}::timestamptz+interval'600 seconds'and cooldown_until<=clock_timestamp()+interval'600 seconds'from public.market_ngx_request_clock`,f.env),'t');
 const cooldown=sql('select cooldown_until from public.market_ngx_request_clock',f.env);
 assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',60);`,f.env),'t');assert.equal(sql('select cooldown_until from public.market_ngx_request_clock',f.env),cooldown,'A shorter subsequent response cannot shorten the saved cooldown');
 end(f,p);assert.equal(fail(f,c,'request_failed'),'t');
 assert.equal(sql("select status||'|'||reason from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'pending|request_failed');
 assert.equal(sql("select d.due_at>=g.cooldown_until from public.market_recovery_dates d cross join public.market_ngx_request_clock g where d.trade_date='2026-11-05'",f.env),'t');assert.equal(claim(f),null,'Saved next-due must defer the visible run throughout Retry-After');
 assert.equal(sql("select attempts from public.market_recovery_documents where trade_date='2026-11-05'and document='summary'",f.env),'1');assert.equal(sql("select count(*)from public.market_recovery_results where trade_date='2026-11-05'",f.env),'0');
 // Force due/10s past only in this synthetic fixture to isolate the independent
 // global cooldown fence from the recovery status/coordinator due-time fence.
 sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05';update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds';",f.env);
 const current=claim(f),next=permit(f,current);bind(f,next);
 const daily=dailyPermit(f);bind(f,daily);
 // An additional synthetic old-history work item tests the unchanged old
 // workflow; none of the three real exhausted target rows is rearmed.
 const oldToken='65000000-0000-4000-8000-000000000004';sql(`insert into public.market_history_targets(trade_date,run_id,status,step,lease_token,started_at,expires_at)values('2026-10-29','${oldRun}','running','summary','${oldToken}',clock_timestamp(),clock_timestamp()+interval'90 seconds');`,f.env);
 const history=sql(`select public.market_history_begin_request('2026-10-29','${oldToken}');`,f.env);bind(f,history);
 for(const id of[next,daily,history])assert.equal(admit(f,id),'','Every workflow must honor recovery source Retry-After');
 assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'1');
 sql("update public.market_ngx_request_clock set cooldown_until=clock_timestamp()-interval'1 second';",f.env);
 for(const id of[next,daily,history]){sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds';",f.env);assert.equal(admit(f,id),id);end(f,id);}
 assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'2');
 }finally{f.close();}});
test('recoverythrottle rejects unstarted/expired/wrongclaim/stopped permits and closes oldhelper/role bypasses',{skip:!enabled},()=>{const f=fixture();try{
 const c=skipOct(f),p=permit(f,c);bind(f,p);assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',600);`,f.env),'f');assert.equal(admit(f,p),p);
 for(const interval of['null','0','604801'])rejects(`set role service_role;select public.market_ngx_throttle('${p}',${interval});`,f.env,/Invalid throttle interval/);
 for(const role of['anon','authenticated','ai_proposer','auto_approver'])rejects(`set role ${role};select public.market_ngx_throttle('${p}',600);`,f.env,/permission denied/);
 rejects(`set role service_role;select public.market_ngx_throttle_before_recovery('${p}',600);`,f.env,/permission denied/);
 sql("update public.market_recovery_dates set lease_token='65000000-0000-4000-8000-000000000005'where trade_date='2026-11-05';",f.env);assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',600);`,f.env),'f');
 sql(`update public.market_recovery_dates set lease_token='${c.lease_token}',expires_at=clock_timestamp()-interval'1 second'where trade_date='2026-11-05';`,f.env);assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',600);`,f.env),'f');
 sql("update public.market_recovery_dates set expires_at=clock_timestamp()+interval'60 seconds'where trade_date='2026-11-05';",f.env);
 sql(`update public.market_recovery_dates set lease_token='${c.lease_token}'where trade_date='2026-11-05';update public.market_ngx_request_permits set expires_at=clock_timestamp()-interval'1 second'where id='${p}';`,f.env);assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',600);`,f.env),'f');
 assert.equal(sql('select cooldown_until is null from public.market_ngx_request_clock',f.env),'t');
 sql('select public.market_set_ngx_collection(false);',f.env);assert.equal(sql(`set role service_role;select public.market_ngx_throttle('${p}',600);`,f.env),'f');
 }finally{f.close();}});

// Exercise real three source admissions and the real cache-write RPC. Fixture
// bytes are synthetic: parser completeness is tested separately by the runtime
// fixture; the DB proves durable capability, counters and publication atomicity.
function finalCachedAttempt(f,{kind='summary',releaseLost=false}={}){
 let c=skipOct(f);
 if(kind==='shares'){const sha=cache(f,c.trade_date,'summary','%PDF-synthetic-summary');advance(f,c,q(sha));sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);c=claim(f);}
 const bytes=Buffer.from(`%PDF-synthetic-final-${kind}`),sha=createHash('sha256').update(bytes).digest('hex');let p;
 for(let n=1;n<=3;n++){
  sql("update public.market_ngx_request_clock set last_started_at=clock_timestamp()-interval'11 seconds'",f.env);
  p=permit(f,c);bind(f,p);assert.equal(admit(f,p),p);
  if(n<3){end(f,p);fail(f,c,'request_failed');sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);c=claim(f);}
 }
 sql(`set role service_role;select public.market_put_ngx_document('${p}',${q(url(c.trade_date,kind))},'${bytes.toString('base64')}','${sha}',null,null);`,f.env);
 if(!releaseLost){end(f,p);rejects(`begin;set role service_role;select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}','${sha}',${kind==='shares'?q(JSON.stringify(identities))+'::jsonb':'null'},null);select 1/0;commit;`,f.env,/division by zero/);}
 sql(`update public.market_ngx_request_permits set expires_at=clock_timestamp()-interval'1 second'where id='${p}';update public.market_recovery_dates set expires_at=clock_timestamp()-interval'1 second'where trade_date='${c.trade_date}';`,f.env);
 return{c,p,sha,bytes};
}
const expireCacheClaim=f=>sql("update public.market_recovery_dates set expires_at=clock_timestamp()-interval'1 second',due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);
const attemptsSnapshot=f=>sql('select jsonb_agg(to_jsonb(a)order by started_at,request_id)from public.market_recovery_attempts a',f.env);
test('final successful cached response survives lost release or rolled-back checkpoint without fourth request and completes full session',{skip:!enabled},()=>{
 for(const releaseLost of[true,false]){const f=fixture();try{
  const original=oldSnapshot(f),{c:old,sha}=finalCachedAttempt(f,{releaseLost}),attempts=attemptsSnapshot(f),c=claim(f);
  assert.equal(c.cache_only,true);assert.equal(c.cache_claim_url,url(c.trade_date,'summary'));assert.equal(c.cache_claim_sha256,sha);assert.equal(permit(f,c),'');assert.equal(claim(f),null);
  rejects(`select public.market_recovery_checkpoint('${old.trade_date}','${old.lease_token}','${sha}');`,f.env,/expired/);
  rejects("update public.market_recovery_dates set cache_only=false where trade_date='2026-11-05'",f.env,/Frozen recovery claim/);
  // A forged unstarted permit cannot turn an authoritative cache-only lease
  // into network capability, independently of the begin-request denial.
  const forged=sql(`insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step)values('${c.trade_date}','recovery','${c.lease_token}',clock_timestamp()+interval'60 seconds','summary')returning id`,f.env);bind(f,forged);assert.equal(admit(f,forged),'');end(f,forged);
  assert.equal(advance(f,c,q(sha)),'t');rejects(`select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}','${sha}');`,f.env,/expired/);
  sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);const shares=claim(f),h=cache(f,shares.trade_date,'shares','%PDF-synthetic-shares');advance(f,shares,`${q(h)},${q(JSON.stringify(identities))}::jsonb,null`);
  sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);assert.equal(sql('set role service_role;'+commit(claim(f)),f.env),'2');
  assert.equal(sql("select row_count from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'2');assert.equal(sql("select attempts||'|'||cache_checks from public.market_recovery_documents where trade_date='2026-11-05'and document='summary'",f.env),'3|1');assert.equal(attemptsSnapshot(f),attempts);assert.equal(oldSnapshot(f),original);
  assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='recovery'",f.env),'3');
 }finally{f.close();}}
});
test('shares final cached response advances import; missing/corrupt/replaced cache terminates honestly with no fourth request',{skip:!enabled},()=>{
 for(const mode of['shares','absent','corrupt','replaced','deleted-after-claim']){const f=fixture();try{
  const{sha}=finalCachedAttempt(f,{kind:mode==='shares'?'shares':'summary'}),before=attemptsSnapshot(f);
  if(mode==='absent')sql(`delete from public.market_document_cache where source_url=${q(url('2026-11-05','summary'))}`,f.env);
  const c=claim(f);
  if(mode==='absent'){assert.equal(c,null);assert.equal(sql("select reason from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'attempts_exhausted');}
  else{
   assert.equal(c.cache_only,true);assert.equal(permit(f,c),'');
   if(mode==='corrupt')sql(`update public.market_document_cache set body_base64='JVBERi1jb3JydXB0'where source_url=${q(c.cache_claim_url)}`,f.env);
   if(mode==='replaced')sql(`update public.market_document_cache set body_sha256='${'1'.repeat(64)}'where source_url=${q(c.cache_claim_url)}`,f.env);
   if(mode==='deleted-after-claim')sql(`delete from public.market_document_cache where source_url=${q(c.cache_claim_url)}`,f.env);
   advance(f,c,`${q(sha)},${mode==='shares'?q(JSON.stringify(identities))+'::jsonb':'null'},null`);
   assert.equal(sql("select status||'|'||coalesce(reason,step)from public.market_recovery_dates where trade_date='2026-11-05'",f.env),mode==='shares'?'pending|import':'missing|cached_document_invalid');
  }
  assert.equal(attemptsSnapshot(f),before);
 }finally{f.close();}}
});
test('cache-only expiry has exactly two lifetime claims; races, repeated Start and lost workers cannot renew it',{skip:!enabled},async()=>{const f=fixture();try{
 finalCachedAttempt(f);const original=oldSnapshot(f),attempts=attemptsSnapshot(f);
 const raced=await Promise.all([parallel('select row_to_json(x)from public.market_recovery_claim()x',f.env),parallel('select row_to_json(x)from public.market_recovery_claim()x',f.env)]);assert.equal(raced.filter(Boolean).length,1);const one=JSON.parse(raced.find(Boolean));assert.equal(one.cache_only,true);
 assert.equal(sql("select cache_checks from public.market_recovery_documents where trade_date='2026-11-05'and document='summary'",f.env),'1');assert.equal(claim(f),null);expireCacheClaim(f);const two=claim(f);assert.equal(two.cache_only,true);assert.notEqual(two.lease_token,one.lease_token);assert.equal(permit(f,two),'');rejects(`select public.market_recovery_checkpoint('${one.trade_date}','${one.lease_token}',null,null,'deferred');`,f.env,/expired/);
 expireCacheClaim(f);assert.equal(claim(f),null);assert.equal(sql("select status||'|'||reason from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'missing|cache_validation_exhausted');start(f);assert.equal(sql("select attempts||'|'||cache_checks from public.market_recovery_documents where trade_date='2026-11-05'and document='summary'",f.env),'3|2');rejects('update public.market_recovery_documents set cache_checks=0',f.env,/Frozen/);assert.equal(attemptsSnapshot(f),attempts);assert.equal(oldSnapshot(f),original);
 }finally{f.close();}});
test('cache-only checkpoint retains Stop/revision, owner, calendar and lease fences',{skip:!enabled},()=>{
 for(const mode of['stop','revision','owner','calendar','expiry']){const f=fixture();try{
  const{sha}=finalCachedAttempt(f),c=claim(f),attempts=attemptsSnapshot(f);
  if(mode==='stop'||mode==='revision'){sql('select public.market_set_ngx_collection(false)',f.env);if(mode==='revision')sql('select public.market_set_ngx_collection(true)',f.env);}
  if(mode==='owner')sql(`update public.app_allowlist set status='revoked'where user_id='${owner}'`,f.env);
  if(mode==='calendar')sql("set role service_role;select public.market_set_holiday('2026-11-05',true,'Synthetic cache-only calendar race')",f.env);
  if(mode==='expiry')expireCacheClaim(f);
  if(mode==='calendar'){advance(f,c,q(sha));assert.equal(sql("select reason from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'calendar_conflict');}
  else rejects(`select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}','${sha}');`,f.env,/stopped|expired|Owner|disabled/);
  assert.equal(attemptsSnapshot(f),attempts);assert.equal(sql("select count(*)from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'0');
 }finally{f.close();}}
});

test('cache binding recheck serializes actual concurrent replacement before or during checkpoint',{skip:!enabled},async()=>{
 for(const replacementFirst of[true,false]){const f=fixture(),sessions=[];try{
  const{sha}=finalCachedAttempt(f),c=claim(f),check=`set role service_role;select public.market_recovery_checkpoint('${c.trade_date}','${c.lease_token}','${sha}');`,replace=`update public.market_document_cache set body_sha256='${'2'.repeat(64)}'where source_url=${q(c.cache_claim_url)};`;
  const first=sqlSession(f,`recovery_cache_first_${process.pid}`);sessions.push(first);first.write(`begin;${replacementFirst?replace:check}select 'FIRST_HELD';`);await waitDatabaseEvidence(f,first,()=>first.output.includes('FIRST_HELD'),'First real cache operation must hold its row lock');
  const second=sqlSession(f,`recovery_cache_second_${process.pid}`);sessions.push(second);second.end(replacementFirst?check:replace);await waitDatabaseEvidence(f,second,()=>observedLock(f,second),'Second real cache operation must wait for first transaction');first.end('commit;');assert.equal((await first.done).code,0);const result=await second.done;assert.equal(result.code,0,result.errors);
  assert.equal(sql("select status||'|'||coalesce(reason,step)from public.market_recovery_dates where trade_date='2026-11-05'",f.env),replacementFirst?'missing|cached_document_invalid':'pending|shares');assert.equal(sql('select count(*)from public.market_recovery_attempts',f.env),'3');
 }finally{for(const session of sessions)await session.stop();f.close();}}
});

function finalCacheToImport(f){
 const{sha}=finalCachedAttempt(f,{releaseLost:true}),c=claim(f);assert.equal(c.cache_only,true);advance(f,c,q(sha));
 sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);const shares=claim(f),h=cache(f,shares.trade_date,'shares','%PDF-synthetic-shares');advance(f,shares,`${q(h)},${q(JSON.stringify(identities))}::jsonb,null`);
 sql("update public.market_recovery_dates set due_at=clock_timestamp()where trade_date='2026-11-05'",f.env);return claim(f);
}
test('final import locks both current cached bodies: committed replacement first rejects; replacement during blocked publication waits',{skip:!enabled},async()=>{
 for(const kind of['summary','shares'])for(const replacementFirst of[true,false]){const f=fixture(),sessions=[];try{
  const c=finalCacheToImport(f),original=oldSnapshot(f),attempts=attemptsSnapshot(f),body=Buffer.from(`%PDF-synthetic-valid-replacement-${kind}`),sha=createHash('sha256').update(body).digest('hex');
  const replace=`update public.market_document_cache set body_base64='${body.toString('base64')}',body_sha256='${sha}'where source_url=${q(url(c.trade_date,kind))};`;
  let importer,editor;
  if(replacementFirst){
   editor=sqlSession(f,`recovery_import_cache_editor_first_${process.pid}`);sessions.push(editor);editor.write(`begin;${replace}select 'REPLACEMENT_HELD';`);await waitDatabaseEvidence(f,editor,()=>editor.output.includes('REPLACEMENT_HELD'),'Actual replacement body and hash must be held uncommitted');
   importer=sqlSession(f,`recovery_import_cache_waits_${process.pid}`);sessions.push(importer);importer.end('set role service_role;'+commit(c));await waitDatabaseEvidence(f,importer,()=>observedLock(f,importer),'Import must wait for exact cached evidence replacement');editor.end('commit;');assert.equal((await editor.done).code,0);const imported=await importer.done;assert.notEqual(imported.code,0);assert.match(imported.errors,kind==='summary'?/Source evidence missing/:/Shares evidence changed/);
   assert.equal(sql("select count(*)from public.market_eod_prices where trade_date='2026-11-05'",f.env),'0');assert.equal(sql("select count(*)from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'0');assert.equal(sql("select count(*)from public.market_recovery_results where trade_date='2026-11-05'",f.env),'0');
  }else{
   const blocker=sqlSession(f,`recovery_import_cache_unique_${process.pid}`);sessions.push(blocker);blocker.write("begin;insert into public.market_instruments(market,symbol,currency,name)values('NGX','ALPHA','NGN','SYNTHETIC ALPHA PLC');select 'UNIQUE_HELD';");await waitDatabaseEvidence(f,blocker,()=>blocker.output.includes('UNIQUE_HELD'),'Unique insertion must block price publication after source locks');
   importer=sqlSession(f,`recovery_import_cache_holds_${process.pid}`);sessions.push(importer);importer.end('set role service_role;'+commit(c));await waitDatabaseEvidence(f,importer,()=>observedLock(f,importer),'Import must reach real instrument uniqueness wait while holding both source rows');
   editor=sqlSession(f,`recovery_import_cache_editor_waits_${process.pid}`);sessions.push(editor);editor.end(replace);await waitDatabaseEvidence(f,editor,()=>observedLock(f,editor),'Real body and hash replacement must wait behind import source-row share lock');
   assert.equal(sql(`select exists(select 1 from pg_stat_activity a where application_name=${q(importer.name)}and a.pid=any(pg_blocking_pids((select pid from pg_stat_activity where application_name=${q(editor.name)}))))`,f.env),'t','Importer itself must block cache replacement');
   assert.equal(sql("select count(*)from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'0');blocker.end('commit;');assert.equal((await blocker.done).code,0);const imported=await importer.done;assert.equal(imported.code,0,imported.errors);assert.equal(imported.output.trim(),'2');assert.equal((await editor.done).code,0);
   assert.equal(sql("select row_count from public.market_verified_sessions where trade_date='2026-11-05'",f.env),'2');assert.equal(sql("select status from public.market_recovery_dates where trade_date='2026-11-05'",f.env),'verified');
  }
  assert.equal(sql(`select body_sha256='${sha}'and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')='${sha}'from public.market_document_cache where source_url=${q(url(c.trade_date,kind))}`,f.env),'t','Both replacement bytes and matching hash actually committed');assert.equal(attemptsSnapshot(f),attempts);assert.equal(oldSnapshot(f),original);assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='recovery'",f.env),'3');
 }finally{for(const session of sessions)await session.stop();f.close();}}
});
test('final import requires both exact cache rows to be locked before any publication',{skip:!enabled},()=>{
 for(const kind of['summary','shares']){const f=fixture();try{const c=readyImport(f);sql(`delete from public.market_document_cache where source_url=${q(url(c.trade_date,kind))}`,f.env);rejects('set role service_role;'+commit(c),f.env,/Source evidence missing/);assert.equal(sql("select count(*)from public.market_eod_prices where trade_date='2026-11-05'",f.env),'0');assert.equal(sql('select count(*)from public.market_verified_sessions',f.env),'0');}finally{f.close();}}
});
