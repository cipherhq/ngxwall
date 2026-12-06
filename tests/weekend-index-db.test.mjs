import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
const enabled=process.env.WEEKEND_DISPOSABLE==='1';let serial=0;
const url="https://doclib.ngxgroup.com/_api/Web/Lists/GetByTitle('DownloadsContent')/items?$select=Title,EncodedAbsUrl,Expiry_Date&$filter=FolderName/Id%20eq%201%20&$orderby=Created%20desc";
const quote=s=>"'"+s.replaceAll("'","''")+"'";
function command(bin,args,env=process.env,input){const r=spawnSync(bin,args,{env,input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
function fixture(){
 if(!process.env.PGDATABASE?.includes('disposable'))throw Error('Disposable database required');
 const name=`weekend_${process.pid}_${++serial}_disposable`;command('createdb',['-T',process.env.PGDATABASE,name]);const f={env:{...process.env,PGDATABASE:name},close:()=>command('dropdb',[name])};
 f.sql=s=>command('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],f.env,s);f.svc=s=>f.sql('set role service_role;'+s);f.clock=t=>f.sql(`update weekend_test.clock set instant=${quote(t)}::timestamptz`);
 try{f.sql(`create schema weekend_test;create table weekend_test.clock(instant timestamptz not null);insert into weekend_test.clock values('2026-12-05 16:30 Africa/Lagos');create function weekend_test.now()returns timestamptz language sql volatile as 'select instant from weekend_test.clock';grant usage on schema weekend_test to service_role;grant select on weekend_test.clock to service_role;grant execute on function weekend_test.now()to service_role;
 do $$declare r record;begin for r in select p.oid,pg_get_functiondef(p.oid)def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and p.prosrc like '%clock_timestamp()%' loop execute replace(r.def,'clock_timestamp()','weekend_test.now()');end loop;end$$;
 update public.market_feature_flags set enabled=true,revision=0 where name='ngx_collection_enabled';update public.market_publication_settings set enabled=true;update public.market_ngx_request_clock set last_started_at=null,cooldown_until=null where singleton;
 insert into public.market_ngx_policy_jobs(policy_date,status,expires_at,requests_used,body_sha256,not_published) values('2026-12-05','ready','2026-12-07',1,encode(sha256(''::bytea),'hex'),true) on conflict(policy_date)do update set status='ready',expires_at=excluded.expires_at,body_sha256=excluded.body_sha256,not_published=true;
 insert into public.market_ngx_policy_cache(singleton,body_base64,body_sha256,not_published) values(true,'',encode(sha256(''::bytea),'hex'),true) on conflict(singleton)do update set body_base64='',body_sha256=excluded.body_sha256,not_published=true;
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot) values('a1000000-0000-4000-8000-000000000001','2026-12-04 21:00 Africa/Lagos','2026-12-04','publication_index','publication','21:00');
 insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision,requests_used,request_id) values('2026-12-04','21:00','awaiting_publication','a1000000-0000-4000-8000-000000000002','2026-12-04 21:00 Africa/Lagos','2026-12-04 21:01 Africa/Lagos','2026-12-04 21:01 Africa/Lagos','2026-12-04 21:16 Africa/Lagos',0,1,'a1000000-0000-4000-8000-000000000001');`);return f;}catch(e){f.close();throw e;}
}
function claim(f){const v=f.svc('select row_to_json(c) from public.market_claim_publication_check() c');return v?JSON.parse(v):null;}
function permit(f,c){const p=f.svc(`select public.market_begin_publication_check('${c.trade_date}','${c.slot}','${c.token}')`);assert.ok(p);assert.equal(f.svc(`select public.market_bind_ngx_policy('${p}',${quote(url)},encode(sha256(''::bytea),'hex'),true)`),'t');return p;}
function listing(date='04-12-2026'){return Buffer.from(JSON.stringify({d:{results:[{Title:'DAILY SUMMARY FOR '+date,EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+date+'.pdf',Expiry_Date:null}]}})).toString('base64');}
function finish(f,c,p,body=listing()){assert.equal(f.svc(`select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}','${body}',encode(sha256(decode('${body}','base64')),'hex'),null,null,null,200,false)`),'t');assert.equal(f.svc(`select public.market_end_ngx_request('${p}')`),'t');}
function concurrent(f,sql){return new Promise((resolve,reject)=>{const p=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:f.env});let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);p.on('error',reject);p.on('close',code=>code===0?resolve(out.trim()):reject(Error(err)));p.stdin.end('set role service_role;'+sql);});}
test('closed-day index receipt registers its frozen prior-session target once',{skip:!enabled},()=>{const f=fixture();try{
 f.clock('2026-12-05 16:29:59 Africa/Lagos');assert.equal(claim(f),null);f.clock('2026-12-05 16:30 Africa/Lagos');const c=claim(f);assert.equal(c.trade_date,'2026-12-05');assert.equal(c.late_target,'2026-12-04');const p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);finish(f,c,p);assert.equal(f.svc('select public.market_register_late_history()'),'t');assert.equal(f.svc('select public.market_register_late_history()'),'f');assert.equal(f.sql("select trade_date||'|'||late_check_date from public.market_history_targets where run_id is null"),'2026-12-04|2026-12-05');assert.equal(claim(f),null);assert.equal(f.sql("select count(*) from public.market_ngx_request_history where kind='publication' and trade_date='2026-12-05'"),'1');
 }finally{f.close();}});
test('window, unknown calendars, revisions and changed target fail closed',{skip:!enabled},()=>{const f=fixture();try{
 f.clock('2026-12-05 21:30 Africa/Lagos');assert.equal(claim(f),null);f.clock('2026-12-05 21:29:59 Africa/Lagos');const c=claim(f);const p=permit(f,c);f.clock('2026-12-05 21:30 Africa/Lagos');assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),'');
 f.clock('2026-12-06 16:30 Africa/Lagos');f.sql("delete from public.market_calendar where calendar_date='2026-12-05' and market='NGX'");assert.equal(claim(f),null);
 }finally{f.close();}});
test('unadmitted expired claim can be reclaimed; admitted crash cannot rearm',{skip:!enabled},()=>{const f=fixture();try{
 const first=claim(f);f.clock('2026-12-05 16:32 Africa/Lagos');const second=claim(f);assert.ok(second);assert.notEqual(first.token,second.token);const p=permit(f,second);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);f.clock('2026-12-05 17:00 Africa/Lagos');assert.equal(claim(f),null);assert.equal(f.sql("select count(*) from public.market_ngx_request_history where kind='publication' and trade_date='2026-12-05'"),'1');
 }finally{f.close();}});
test('concurrent claimants and admissions issue only one request',{skip:!enabled},async()=>{const f=fixture();try{
 const claims=await Promise.all([concurrent(f,'select row_to_json(c) from public.market_claim_publication_check() c'),concurrent(f,'select row_to_json(c) from public.market_claim_publication_check() c')]);assert.equal(claims.filter(Boolean).length,1);const c=JSON.parse(claims.find(Boolean));const p=permit(f,c);const results=await Promise.all([concurrent(f,`select public.market_admit_ngx_request('${p}')`),concurrent(f,`select public.market_admit_ngx_request('${p}')`)]);assert.deepEqual(results.filter(Boolean),[p]);
 }finally{f.close();}});
test('calendar edits, disabled collection, cooldown and missing prior receipt deny admission',{skip:!enabled},()=>{const f=fixture();try{
 let c=claim(f),p=permit(f,c);f.sql("update public.market_calendar set is_trading_day=false where market='NGX' and calendar_date='2026-12-04'");assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),'');f.sql("update public.market_calendar set is_trading_day=true where market='NGX' and calendar_date='2026-12-04'");
 f.sql("update public.market_feature_flags set enabled=false where name='ngx_collection_enabled'");assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),'');f.sql("update public.market_feature_flags set enabled=true where name='ngx_collection_enabled'");
 f.sql("update public.market_ngx_request_clock set cooldown_until=weekend_test.now()+interval '1 minute'");assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),'');f.sql("update public.market_ngx_request_clock set cooldown_until=null,last_started_at=weekend_test.now()-interval '9 seconds'");assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),'');f.sql("update public.market_ngx_request_clock set last_started_at=weekend_test.now()-interval '10 seconds'");assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);
 }finally{f.close();}});
test('no request when prior receipt is absent',{skip:!enabled},()=>{const f=fixture();try{
 f.sql("delete from public.market_publication_checks where trade_date='2026-12-04'");assert.equal(claim(f),null);
 }finally{f.close();}});
test('a malformed target listing cannot queue history or spend a PDF allowance',{skip:!enabled},()=>{const f=fixture();try{
 const c=claim(f),p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);const bad=Buffer.from(JSON.stringify({d:{results:[{Title:'DAILY SUMMARY FOR 04-12-2026',EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2003-12-2026.pdf',Expiry_Date:null}]}})).toString('base64');const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:f.env,input:`set role service_role;select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}','${bad}',encode(sha256(decode('${bad}','base64')),'hex'),null,null,null,200,false)`,encoding:'utf8'});assert.notEqual(result.status,0);assert.match(result.stderr,/Conflicting publication evidence/);assert.equal(f.svc(`select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}',null,null,null,null,'invalid_listing',null,false)`),'t');assert.equal(f.svc(`select public.market_end_ngx_request('${p}')`),'t');assert.equal(f.svc('select public.market_register_late_history()'),'f');assert.equal(f.sql("select count(*) from public.market_ngx_request_history where document in ('summary','shares')"),'0');assert.equal(claim(f),null);
 }finally{f.close();}});
test('conditional 304 requires a matching cached body and still consumes the single request',{skip:!enabled},()=>{const f=fixture();try{
 const body=listing();f.sql(`insert into public.market_publication_cache(singleton,body_base64,body_sha256,etag,observed_at,request_id) values(true,'${body}',encode(sha256(decode('${body}','base64')),'hex'),'"fixture"',weekend_test.now()-interval '1 day','a1000000-0000-4000-8000-000000000001') on conflict(singleton)do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,observed_at=excluded.observed_at,request_id=excluded.request_id`);
 const c=claim(f),p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);assert.equal(f.svc(`select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}','${body}',encode(sha256(decode('${body}','base64')),'hex'),'"fixture"',null,null,304,true)`),'t');assert.equal(f.svc(`select public.market_end_ngx_request('${p}')`),'t');assert.equal(f.svc('select public.market_register_late_history()'),'t');assert.equal(claim(f),null);
 }finally{f.close();}});
test('publication and helper privileges remain service-only or private',{skip:!enabled},()=>{const f=fixture();try{
 for(const role of ['anon','authenticated','ai_proposer','auto_approver'])assert.equal(f.sql(`select has_function_privilege('${role}','public.market_claim_publication_check()','execute') or has_function_privilege('${role}','public.market_admit_ngx_request(uuid)','execute') or has_function_privilege('${role}','public.market_weekend_missing_target(date)','execute')`),'f');
 assert.equal(f.sql("select has_function_privilege('service_role','public.market_claim_publication_check_before_weekend()','execute') or has_function_privilege('service_role','public.market_admit_ngx_request_before_weekend(uuid)','execute') or has_function_privilege('service_role','public.market_finish_publication_check_before_weekend(date,text,uuid,text,text,text,text,text,integer,boolean)','execute')"),'f');
 }finally{f.close();}});

test('registered target or previously verified target never earns another check',{skip:!enabled},()=>{for(const mode of ['registered','verified']){const f=fixture();try{
 if(mode==='registered')f.sql("insert into public.market_history_targets(trade_date,run_id,late_check_date,late_check_slot)values('2026-12-04',null,'2026-12-04','21:00')");
 else f.sql("insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values('2026-12-04','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf',repeat('a',64),1,'[]')");
 assert.equal(claim(f),null);
 }finally{f.close();}}});
test('the last instant in the approved window admits one index request',{skip:!enabled},()=>{const f=fixture();try{
 f.clock('2026-12-05 21:29:59 Africa/Lagos');const c=claim(f);assert.ok(c);const p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);finish(f,c,p);assert.equal(f.svc('select public.market_register_late_history()'),'t');assert.equal(claim(f),null);
 }finally{f.close();}});
test('unmatched conditional body fails without restoring consumed allowance',{skip:!enabled},()=>{const f=fixture();try{
 const c=claim(f),p=permit(f,c),body=listing();assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);
 const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:f.env,input:`set role service_role;select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}','${body}',encode(sha256(decode('${body}','base64')),'hex'),null,null,null,304,true)`,encoding:'utf8'});assert.notEqual(result.status,0);assert.match(result.stderr,/Conditional publication evidence required/);
 assert.equal(f.svc(`select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}',null,null,null,null,'persistence',null,false)`),'t');assert.equal(f.svc(`select public.market_end_ngx_request('${p}')`),'t');assert.equal(claim(f),null);assert.equal(f.svc('select public.market_register_late_history()'),'f');
 }finally{f.close();}});
test('Sunday and a declared holiday use calendar evidence, never weekday guesses',{skip:!enabled},()=>{for(const date of ['2026-12-06','2026-12-07']){const f=fixture();try{
 if(date==='2026-12-07')f.sql("update public.market_calendar set is_trading_day=false where market='NGX' and calendar_date='2026-12-07'");f.clock(date+' 16:30 Africa/Lagos');const c=claim(f);assert.ok(c);assert.equal(c.trade_date,date);assert.equal(c.late_target,'2026-12-04');
 }finally{f.close();}}});
test('a weekend 429 applies the shared cooldown and cannot rearm the daily credit',{skip:!enabled},()=>{const f=fixture();try{
 const c=claim(f),p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);assert.equal(f.svc(`select public.market_finish_publication_check('${c.trade_date}','${c.slot}','${c.token}',null,null,null,null,'throttled',429,false)`),'t');assert.equal(f.svc(`select public.market_ngx_throttle('${p}',40)`),'t');assert.equal(f.sql("select cooldown_until=weekend_test.now()+interval '40 seconds' from public.market_ngx_request_clock"),'t');assert.equal(f.svc(`select public.market_end_ngx_request('${p}')`),'t');f.clock('2026-12-05 16:32 Africa/Lagos');assert.equal(claim(f),null);
 }finally{f.close();}});

test('a fully known closure longer than 32 days does not invent a recency cutoff',{skip:!enabled},()=>{const f=fixture();try{
 f.sql("update public.market_calendar set is_trading_day=false where market='NGX' and calendar_date between '2026-11-01' and '2026-12-05';insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)values('a2000000-0000-4000-8000-000000000001','2026-10-30 21:00 Africa/Lagos','2026-10-30','publication_index','publication','21:00');insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision,requests_used,request_id)values('2026-10-30','21:00','awaiting_publication','a2000000-0000-4000-8000-000000000002','2026-10-30 21:00 Africa/Lagos','2026-10-30 21:01 Africa/Lagos','2026-10-30 21:01 Africa/Lagos','2026-10-30 21:16 Africa/Lagos',0,1,'a2000000-0000-4000-8000-000000000001')");
 const c=claim(f);assert.ok(c);assert.equal(c.late_target,'2026-10-30');
 }finally{f.close();}});
async function lockedWriter(f,statement){
 const marker='weekend-test-writer';const proc=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:f.env});let out='',err='';proc.stdout.on('data',x=>out+=x);proc.stderr.on('data',x=>err+=x);
 const done=new Promise((resolve,reject)=>{proc.on('error',reject);proc.on('close',code=>code===0?resolve(out):reject(Error(err)));});
 proc.stdin.end(`begin;${statement};select pg_advisory_xact_lock(hashtextextended('${marker}',0));select pg_sleep(1);commit;`);
 for(let i=0;i<100;i++){if(f.sql(`select not pg_try_advisory_xact_lock(hashtextextended('${marker}',0))`)==='t')return {done};await new Promise(resolve=>setTimeout(resolve,20));}
 throw Error('Writer did not acquire lock');
}
test('calendar and late-target changes that win the race deny final admission',{skip:!enabled},async()=>{for(const mode of ['calendar','target']){const f=fixture();try{
 const c=claim(f),p=permit(f,c);const statement=mode==='calendar'?"update public.market_calendar set is_trading_day=false where market='NGX' and calendar_date='2026-12-04'":"select pg_advisory_xact_lock(hashtextextended('ngx-history-order',0));insert into public.market_history_targets(trade_date,run_id,late_check_date,late_check_slot) values('2026-12-04',null,'2026-12-04','21:00')";
 const writer=await lockedWriter(f,statement);const admitted=await concurrent(f,`select public.market_admit_ngx_request('${p}')`);await writer.done;assert.equal(admitted,'');assert.equal(f.sql("select count(*) from public.market_ngx_request_history where kind='publication' and trade_date='2026-12-05'"),'0');
 }finally{f.close();}}});
test('stale revision and a source-denial stop fence the weekend permit',{skip:!enabled},()=>{for(const mode of ['revision','stop']){const f=fixture();try{
 const c=claim(f),p=permit(f,c);
 if(mode==='revision'){f.sql("update public.market_feature_flags set revision=revision+1 where name='ngx_collection_enabled'");assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),'');}
 else{assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);assert.equal(f.svc('select public.market_set_ngx_collection(false)'),'draining');assert.equal(f.sql(`select stopping from public.market_ngx_request_permits where id='${p}'`),'t');assert.equal(claim(f),null);}
 }finally{f.close();}}});

test('a valid target survives an unrelated conflicting closed-day entry',{skip:!enabled},()=>{const f=fixture();try{
 const rows=[{Title:'DAILY SUMMARY FOR 04-12-2026',EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf',Expiry_Date:null},{Title:'DAILY SUMMARY FOR 05-12-2026',EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2003-12-2026.pdf',Expiry_Date:null}];const body=Buffer.from(JSON.stringify({d:{results:rows}})).toString('base64');const c=claim(f),p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);finish(f,c,p,body);assert.equal(f.svc('select public.market_register_late_history()'),'t');assert.equal(f.sql("select trade_date from public.market_history_targets where run_id is null"),'2026-12-04');
 }finally{f.close();}});

test('exceptional receipt can never grant a same-day PDF after calendar edit',{skip:!enabled},()=>{const f=fixture();try{
 const rows=['04-12-2026','05-12-2026'].map(d=>({Title:'DAILY SUMMARY FOR '+d,EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+d+'.pdf',Expiry_Date:null}));const body=Buffer.from(JSON.stringify({d:{results:rows}})).toString('base64');const c=claim(f),p=permit(f,c);assert.equal(f.svc(`select public.market_admit_ngx_request('${p}')`),p);finish(f,c,p,body);assert.equal(f.sql("select status from public.market_publication_checks where trade_date='2026-12-05'"),'late_published');f.sql("update public.market_calendar set is_trading_day=true where market='NGX' and calendar_date='2026-12-05'");f.clock('2026-12-05 16:45 Africa/Lagos');assert.equal(f.svc('select count(*) from public.market_claim_published_import()'),'0');assert.equal(f.sql("select count(*) from public.market_ngx_request_history where document in ('summary','shares')"),'0');
 }finally{f.close();}});
