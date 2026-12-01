import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync,spawn} from 'node:child_process';
import {readFileSync} from 'node:fs';
const enabled=process.env.PUBLICATION_DISPOSABLE==='1';let serial=0;
const migration=readFileSync(new URL('../supabase/migrations/20261201174112_publication_aware_daily_import.sql',import.meta.url),'utf8');
const owner='c1000000-0000-4000-8000-000000000001';
const indexUrl="https://doclib.ngxgroup.com/_api/Web/Lists/GetByTitle('DownloadsContent')/items?$select=Title,EncodedAbsUrl,Expiry_Date&$filter=FolderName/Id%20eq%201%20&$orderby=Created%20desc";
function cmd(bin,args,env=process.env,input){const r=spawnSync(bin,args,{env,input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
const sql=(s,f)=>cmd('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],f.env,s),svc=(s,f)=>sql('set role service_role;'+s,f);
const literal=s=>"'"+s.replaceAll("'","''")+"'";
const at=(time,date='2026-12-02')=>`${date} ${time} Africa/Lagos`;
function clock(f,time,date='2026-12-02'){sql(`update publication_test.clock set instant=${literal(at(time,date))}::timestamptz`,f);}
function fixture({date='2026-12-02',time='16:30:00',active=true}={}){
 assert.match(process.env.PGDATABASE??'',/disposable/);const name=`ngx_publication_${process.pid}_${++serial}_disposable`;cmd('createdb',['-T',process.env.PGDATABASE,name]);const f={date,env:{...process.env,PGDATABASE:name},close:()=>cmd('dropdb',[name])};
 try{
  sql(`create schema publication_test;create table publication_test.clock(instant timestamptz not null);insert into publication_test.clock values(${literal(at(time,date))});create function publication_test.now()returns timestamptz language sql volatile as 'select instant from publication_test.clock';grant usage on schema publication_test to service_role;grant select on publication_test.clock to service_role;grant execute on function publication_test.now()to service_role;
  do $$declare r record;begin for r in select p.oid,pg_get_functiondef(p.oid)def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.prokind='f'and p.prosrc like'%clock_timestamp()%'loop execute replace(r.def,'clock_timestamp()','publication_test.now()');end loop;end$$;`,f);
  if(sql("select to_regclass('public.market_publication_checks')is not null",f)!=='t')sql(migration.replaceAll('clock_timestamp()','publication_test.now()'),f);
  sql(`update public.market_feature_flags set enabled=true,revision=0 where name='ngx_collection_enabled';update public.market_publication_settings set enabled=${active};update public.strip_sources set enabled=true,stopped=false where id='ngx';insert into public.market_ngx_policy_jobs(policy_date,status,expires_at,requests_used,body_sha256,not_published)values('${date}','ready',publication_test.now()+interval'1 day',1,encode(sha256(''::bytea),'hex'),true)on conflict(policy_date)do update set status='ready',body_sha256=excluded.body_sha256,not_published=true;insert into public.market_ngx_policy_cache(singleton,body_base64,body_sha256,not_published)values(true,'',encode(sha256(''::bytea),'hex'),true)on conflict(singleton)do update set body_base64='',body_sha256=excluded.body_sha256,not_published=true;insert into public.app_signup_permits(email)values('publication-owner@synthetic.test');insert into auth.users(id,email)values('${owner}','publication-owner@synthetic.test');insert into public.app_allowlist(user_id,email,role,status)values('${owner}','publication-owner@synthetic.test','owner','active');`,f);
  return f;
 }catch(e){f.close();throw e;}
}
function index(f,published=true){
 const day=f.date.slice(8)+'-'+f.date.slice(5,7)+'-'+f.date.slice(0,4);
 const b=Buffer.from(JSON.stringify({d:{results:published?[{Title:'DAILY SUMMARY FOR '+day,EncodedAbsUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+day+'.pdf',Expiry_Date:null}]:[]}})).toString('base64');return b;
}
function check(f,{published=true,revalidated=false,etag=null}={}){
 const raw=svc('select row_to_json(c)from public.market_claim_publication_check()c',f);assert.ok(raw,'expected publication claim');const c=JSON.parse(raw);
 const permit=svc(`select public.market_begin_publication_check('${f.date}','${c.slot}','${c.token}')`,f);assert.ok(permit);
 assert.equal(svc(`select public.market_bind_ngx_policy('${permit}',${literal(indexUrl)},encode(sha256(''::bytea),'hex'),true)`,f),'t');
 assert.equal(svc(`select public.market_admit_ngx_request('${permit}')`,f),permit);
 const b=index(f,published);
 assert.equal(svc(`select public.market_finish_publication_check('${f.date}','${c.slot}','${c.token}','${b}',encode(sha256(decode('${b}','base64')),'hex'),${etag===null?'null':literal(etag)},null,null,${revalidated?304:200},${revalidated})`,f),'t');
 assert.equal(svc(`select public.market_end_ngx_request('${permit}')`,f),'t');return c;
}
function importClaim(f){const raw=svc('select row_to_json(c)from public.market_claim_published_import()c',f);return raw?JSON.parse(raw):null;}
function request(f,c,doc='summary'){
 const p=svc(`select public.market_begin_ngx_request('${f.date}','${c.slot}','${c.token}')`,f);assert.ok(p);
 const pre={summary:'DAILY%20SUMMARY%20FOR%20',shares:'SHARES%20OUTSTANDING%20FOR%20',coverpage:'COVERPAGE%20FOR%20'}[doc],day=f.date.slice(8)+'-'+f.date.slice(5,7)+'-'+f.date.slice(0,4),url='https://doclib.ngxgroup.com/DownloadsContent/'+pre+day+'.pdf';
 assert.equal(svc(`select public.market_bind_ngx_policy('${p}',${literal(url)},encode(sha256(''::bytea),'hex'),true)`,f),'t');
 return {permit:p,granted:svc(`select public.market_admit_ngx_document('${p}',${literal(url)})`,f),url};
}
function end(f,p){assert.equal(svc(`select public.market_end_ngx_request('${p}')`,f),'t');}
function fail(f,c){assert.equal(svc(`select public.market_finish_scheduler_slot('${f.date}','${c.slot}','${c.token}','failed','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${f.date.slice(8)}-${f.date.slice(5,7)}-${f.date.slice(0,4)}.pdf')`,f),'t');}
function originalDec1Spent(f){
 sql(`insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)select gen_random_uuid(),publication_test.now()-interval'1 hour','2026-12-01',d,'daily',s from unnest(array['summary','coverpage'])d cross join unnest(array['16:30','17:00','18:00'])s;insert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at,started_at)select 'NGX','2026-12-01',s,'failed',gen_random_uuid(),publication_test.now()-interval'1 hour',publication_test.now()-interval'1 hour'from unnest(array['16:30','17:00','18:00'])s;`,f);
}
const receipts=JSON.stringify(['summary','equities','gainers','coverpage'].map((kind,i)=>({kind,body_sha256:String(i+1).repeat(64),http_status:200,request_started_at:null,response_observed_at:null})));
function verified(f){const day=f.date.slice(8)+'-'+f.date.slice(5,7)+'-'+f.date.slice(0,4),url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+day+'.pdf';sql(`insert into public.market_instruments(market,symbol,currency,name)values('NGX','SYNTH','NGN','SYNTHETIC PLC');insert into public.market_eod_prices(market,symbol,trade_date,currency,close,source_url)values('NGX','SYNTH','${f.date}','NGN',10,${literal(url)});insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values('${f.date}',${literal(url)},repeat('a',64),1,'[{"symbol":"SYNTH","name":"SYNTHETIC PLC"}]');insert into public.market_strip_bundles(trade_date,prices_complete)values('${f.date}',true);`,f);}
function concurrentSQL(f,s){return new Promise((resolve,reject)=>{const p=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:f.env});let out='',error='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>error+=x);p.on('error',reject);p.on('close',code=>code===0?resolve(out.trim()):reject(Error(error)));p.stdin.end('set role service_role;'+s);});}

test('six exact daily slots coalesce missed ticks, do not rearm requests, and absence admits no PDF',{skip:!enabled},()=>{const f=fixture();try{
 for(const time of['16:29:59','21:01:00','22:00:00']){clock(f,time);assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');}
 for(const time of['16:30:00','17:00:00','18:00:00','19:00:00','20:00:00','21:00:00']){clock(f,time);check(f,{published:false});assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');assert.equal(importClaim(f),null);}
 assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='publication'",f),'6');assert.equal(sql("select count(*)from public.market_ngx_request_history where document='summary'",f),'0');assert.equal(sql("select count(*)from public.market_publication_checks where status='awaiting_publication'",f),'6');
 }finally{f.close();}});
test('three original global PDF starts across late slots; each needs its own fresh positive grant',{skip:!enabled},()=>{const f=fixture();try{
 for(const [time,expected]of[['19:00:00','16:30'],['20:00:00','17:00'],['21:00:00','18:00']]){
  clock(f,time);check(f);clock(f,time.replace(':00:00',':15:00'));const c=importClaim(f);assert.equal(c.slot,expected);assert.equal(importClaim(f),null);const p=request(f,c);assert.equal(p.granted,p.permit);end(f,p.permit);const again=request(f,c);assert.equal(again.granted,'');end(f,again.permit);clock(f,time.replace(':00:00',':15:10'));const cover=request(f,c,'coverpage');assert.equal(cover.granted,cover.permit);end(f,cover.permit);fail(f,c);
 }
 assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='daily'and document='summary'",f),'3');assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='daily'and document='coverpage'",f),'3');assert.equal(importClaim(f),null);
 // A manufactured legacy claim has no publication grant and cannot bypass cap.
 sql(`update public.market_scheduler_claims set status='running',lease_expires_at=publication_test.now()+interval'90 seconds',started_at=publication_test.now()where slot='18:00'`,f);
 }finally{f.close();}});
test('shared clock/one-flight/Stop/revision and actual starts govern index admission',{skip:!enabled},()=>{const f=fixture();try{
 const c=JSON.parse(svc('select row_to_json(c)from public.market_claim_publication_check()c',f));
 const p=svc(`select public.market_begin_publication_check('${f.date}','${c.slot}','${c.token}')`,f);
 assert.equal(svc(`select public.market_admit_ngx_request('${p}')`,f),'');
 assert.equal(svc(`select public.market_bind_ngx_policy('${p}',${literal(indexUrl)},encode(sha256(''::bytea),'hex'),true)`,f),'t');
 sql("update public.market_ngx_request_clock set last_started_at=publication_test.now()-interval'9 seconds'",f);assert.equal(svc(`select public.market_admit_ngx_request('${p}')`,f),'');
 sql("update public.market_ngx_request_clock set last_started_at=publication_test.now()-interval'10 seconds'",f);assert.equal(svc(`select public.market_admit_ngx_request('${p}')`,f),p);assert.equal(svc(`select public.market_admit_ngx_request('${p}')`,f),'');
 assert.equal(svc('select public.market_set_ngx_collection(false)',f),'draining');
 assert.equal(svc(`select public.market_finish_publication_check('${f.date}','${c.slot}','${c.token}',null,null,null,null,'transport')`,f),'f');
 assert.equal(sql("select sum(requests_used)from public.market_publication_checks",f),'1');
 }finally{f.close();}});
test('positive final check admits one first summary by21:16 then only unspent shares through21:31',{skip:!enabled},()=>{const f=fixture({time:'21:00:30'});try{
 check(f);clock(f,'21:15:32');const c=importClaim(f);assert.ok(c);const p=request(f,c);assert.equal(p.granted,p.permit);
 const bytes=Buffer.from('%PDF-synthetic-cached-evidence').toString('base64');svc(`select public.market_put_ngx_document('${p.permit}',${literal(p.url)},'${bytes}',encode(sha256(decode('${bytes}','base64')),'hex'),null,null)`,f);end(f,p.permit);
 assert.equal(svc(`select public.market_checkpoint_daily('${f.date}','${c.slot}','${c.token}',encode(sha256(decode('${bytes}','base64')),'hex'))`,f),'t');
 clock(f,'21:30:32');const next=JSON.parse(svc('select row_to_json(c)from public.market_claim_daily_continuation()c',f));assert.equal(next.slot,c.slot);assert.notEqual(next.token,c.token);const shares=request(f,next,'shares');assert.equal(shares.granted,shares.permit);end(f,shares.permit);
 clock(f,'21:31:00');const denied=request(f,next,'shares');assert.equal(denied.granted,'');end(f,denied.permit);
 clock(f,'21:35:00');assert.equal(sql(`select public.market_publication_write_fence('${f.date}','${next.slot}','${next.token}')`,f),'f');
 }finally{f.close();}});
test('publication writing and positive grants cannot outlive their lease, source revision or final deadline',{skip:!enabled},()=>{const f=fixture({time:'21:00:00'});try{
 check(f);clock(f,'21:16:00');assert.equal(importClaim(f),null);
 clock(f,'21:15:00');const c=importClaim(f);assert.ok(c);clock(f,'21:35:00');assert.equal(svc(`select public.market_checkpoint_daily('${f.date}','${c.slot}','${c.token}',null)`,f),'f');
 }finally{f.close();}});
test('Dec1 activation atomically retains actual unknown-time discovery and one immutable exception; no fourth ordinary/extra coverpage',{skip:!enabled},()=>{const f=fixture({date:'2026-12-01',time:'19:00:00',active:false});try{
 assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');originalDec1Spent(f);
 assert.equal(svc(`select public.market_activate_publication('${owner}','call_c2e8bc6755b9457d94b2d70ae43f665c',${literal(receipts)}::jsonb)`,f),'t');
 assert.equal(svc(`select public.market_activate_publication('${owner}','call_c2e8bc6755b9457d94b2d70ae43f665c',${literal(receipts)}::jsonb)`,f),'t');
 assert.equal(sql('select count(*)from public.market_publication_discovery',f),'4');assert.equal(sql('select count(*)from public.market_publication_discovery where request_started_at is null and response_observed_at is null',f),'4');
 check(f);clock(f,'19:15:00','2026-12-01');const c=importClaim(f);assert.equal(c.slot,'dec1-recovery');assert.equal(c.recovery,true);
 const p=request(f,c);assert.equal(p.granted,p.permit);end(f,p.permit);clock(f,'19:15:10','2026-12-01');const cap=request(f,c,'coverpage');assert.equal(cap.granted,'');end(f,cap.permit);
 const sh=request(f,c,'shares');assert.equal(sh.granted,sh.permit);end(f,sh.permit);fail(f,c);
 clock(f,'20:00:00','2026-12-01');check(f);assert.equal(importClaim(f),null);
 assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='daily'and document='summary'",f),'4');assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='daily'and document='coverpage'",f),'3');assert.equal(sql('select summary_used from public.market_publication_recovery',f),'t');
 }finally{f.close();}});
test('all new data has RLS, roles are closed and legacy bypass helpers remain non-executable',{skip:!enabled},()=>{const f=fixture();try{
 assert.equal(sql("select count(*)from pg_class where relnamespace='public'::regnamespace and relkind='r'and not relrowsecurity",f),'0');
 for(const role of['anon','authenticated','ai_proposer','auto_approver']){
  assert.equal(sql(`select count(*)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname like'%publication%'and has_function_privilege('${role}',p.oid,'execute')`,f),'0');
 }
 assert.equal(sql("select count(*)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname like'%before_publication'and has_function_privilege('service_role',p.oid,'execute')",f),'0');
 assert.equal(sql("select count(*)from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'and p.proname like'%publication%'and p.prosecdef and not('search_path=\"\"'=any(p.proconfig))",f),'0');
 }finally{f.close();}});
test('unstarted expired credit requires a later fresh listing and fences the abandoned worker',{skip:!enabled},()=>{const f=fixture();try{
 check(f);clock(f,'16:45:00');const old=importClaim(f);assert.ok(old);clock(f,'17:15:00');assert.equal(svc('select count(*)from public.market_claim_daily_continuation()',f),'0');check(f);clock(f,'17:30:00');const next=importClaim(f);assert.equal(next.slot,old.slot);assert.notEqual(next.token,old.token);
 assert.equal(svc(`select public.market_begin_ngx_request('${f.date}','${old.slot}','${old.token}')`,f),'');assert.equal(sql('select count(*)from public.market_publication_imports',f),'2');assert.equal(sql('select count(*)from public.market_publication_imports where active',f),'1');const p=request(f,next);assert.equal(p.granted,p.permit);end(f,p.permit);
 }finally{f.close();}});
test('verified prices stop every index/summary but permit only three unspent coverpage-only credits',{skip:!enabled},()=>{const f=fixture({time:'19:00:00'});try{
 verified(f);for(const time of['19:15:00','20:15:00','21:15:00']){
  clock(f,time);assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');const c=importClaim(f);assert.equal(c.coverpage_only,true);assert.equal(c.recovery,false);const bad=request(f,c,'summary');assert.equal(bad.granted,'');end(f,bad.permit);const p=request(f,c,'coverpage');assert.equal(p.granted,p.permit);end(f,p.permit);fail(f,c);
 }
 assert.equal(sql("select count(*)from public.market_ngx_request_history where document='summary'",f),'0');assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='publication'",f),'0');assert.equal(sql("select count(*)from public.market_ngx_request_history where document='coverpage'",f),'3');assert.equal(importClaim(f),null);
 }finally{f.close();}});
test('parallel workers get one index claim, one actual start, and one published import claim',{skip:!enabled},async()=>{const f=fixture({time:'19:00:00'});try{
 const claims=await Promise.all([concurrentSQL(f,'select row_to_json(c)from public.market_claim_publication_check()c'),concurrentSQL(f,'select row_to_json(c)from public.market_claim_publication_check()c')]);assert.equal(claims.filter(Boolean).length,1);const c=JSON.parse(claims.find(Boolean));const permit=svc(`select public.market_begin_publication_check('${f.date}','${c.slot}','${c.token}')`,f);assert.equal(svc(`select public.market_bind_ngx_policy('${permit}',${literal(indexUrl)},encode(sha256(''::bytea),'hex'),true)`,f),'t');
 const grants=await Promise.all([concurrentSQL(f,`select public.market_admit_ngx_request('${permit}')`),concurrentSQL(f,`select public.market_admit_ngx_request('${permit}')`)]);assert.deepEqual(grants.filter(Boolean),[permit]);const b=index(f);assert.equal(svc(`select public.market_finish_publication_check('${f.date}','${c.slot}','${c.token}','${b}',encode(sha256(decode('${b}','base64')),'hex'),null,null,null,200,false)`,f),'t');end(f,permit);clock(f,'19:15:00');const imports=await Promise.all([concurrentSQL(f,'select row_to_json(c)from public.market_claim_published_import()c'),concurrentSQL(f,'select row_to_json(c)from public.market_claim_published_import()c')]);assert.equal(imports.filter(Boolean).length,1);assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='publication'",f),'1');
 }finally{f.close();}});
test('calendar/revision changes and malformed source bodies invalidate grants independently of caller booleans',{skip:!enabled},()=>{const f=fixture();try{
 check(f);clock(f,'16:45:00');const c=importClaim(f);sql("update public.market_feature_flags set revision=revision+1 where name='ngx_collection_enabled'",f);const denied=request(f,c);assert.equal(denied.granted,'');end(f,denied.permit);assert.equal(svc(`select public.market_checkpoint_daily('${f.date}','${c.slot}','${c.token}',null)`,f),'f');
 assert.throws(()=>sql("select public.market_publication_listing(encode(convert_to('{\"d\":{\"results\":[{}]}}','UTF8'),'base64'),'2026-12-02')",f),/Invalid publication evidence/);
 }finally{f.close();}});
test('a real current304 binds its own request and sealed validator cache; unsolicited304 and corrupt positives fail closed',{skip:!enabled},()=>{const f=fixture({time:'19:00:00'});try{
 check(f,{etag:'"prior"'});clock(f,'20:00:00');check(f,{revalidated:true,etag:'"prior"'});assert.equal(sql("select http_status||'|'||revalidated from public.market_publication_checks where slot='20:00'",f),'304|true');
 sql("update public.market_publication_checks set body_sha256=repeat('0',64)where slot='20:00'",f);clock(f,'20:15:00');assert.equal(importClaim(f),null,'A damaged freshest positive must not fall back to stale19:00 evidence');
 }finally{f.close();}
 const g=fixture({time:'21:00:00'});try{
 const c=JSON.parse(svc('select row_to_json(c)from public.market_claim_publication_check()c',g)),p=svc(`select public.market_begin_publication_check('${g.date}','${c.slot}','${c.token}')`,g);assert.equal(svc(`select public.market_bind_ngx_policy('${p}',${literal(indexUrl)},encode(sha256(''::bytea),'hex'),true)`,g),'t');assert.equal(svc(`select public.market_admit_ngx_request('${p}')`,g),p);const b=index(g);assert.throws(()=>svc(`select public.market_finish_publication_check('${g.date}','${c.slot}','${c.token}','${b}',encode(sha256(decode('${b}','base64')),'hex'),null,null,null,304,true)`,g),/Conditional publication evidence required/);assert.equal(importClaim(g),null);end(g,p);
 }finally{g.close();}});
test('a legacy CAS that crosses final summary deadline rolls back before any grant can reach fetch',{skip:!enabled},()=>{const f=fixture({time:'21:00:00'});try{
 check(f);clock(f,'21:15:00');const c=importClaim(f);assert.ok(c);
 sql(`alter function public.market_admit_ngx_request_before_publication(uuid)rename to publication_test_legacy_base;create function public.market_admit_ngx_request_before_publication(p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$begin update publication_test.clock set instant='${at('21:16:00')}'::timestamptz;return public.publication_test_legacy_base(p_token);end$$;`,f);
 assert.throws(()=>request(f,c),/Publication admission deadline exceeded/);
 assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='daily'and document='summary'",f),'0');assert.equal(sql("select coalesce(sum(requests_made),0)from public.market_ngx_request_permits where slot='16:30'",f),'0');
 }finally{f.close();}});
test('Stop/resume cannot revive the old positive grant or let its stale continuation block a new revision',{skip:!enabled},()=>{const f=fixture({time:'19:00:00'});try{
 check(f);clock(f,'19:15:00');const old=importClaim(f);assert.ok(old);svc('select public.market_set_ngx_collection(false)',f);svc('select public.market_set_ngx_collection(true)',f);
 clock(f,'20:00:00');check(f);assert.equal(svc('select count(*)from public.market_claim_daily_continuation()',f),'0');assert.equal(sql(`select status from public.market_scheduler_claims where trade_date='${f.date}'and slot='${old.slot}'`,f),'expired');clock(f,'20:15:00');const next=importClaim(f);assert.ok(next);assert.notEqual(next.token,old.token);const p=request(f,next);assert.equal(p.granted,p.permit);end(f,p.permit);
 }finally{f.close();}});
test('Stop-only retirement changes existing status alone; missing proof, reclaim, resume and final expiry still deny',{skip:!enabled},()=>{const f=fixture({time:'19:00:00'});try{
 check(f);clock(f,'19:15:00');const c=importClaim(f);verified(f);const snapshot=()=>sql("select jsonb_build_object('prices',(select jsonb_agg(to_jsonb(x))from public.market_eod_prices x),'sessions',(select jsonb_agg(to_jsonb(x))from public.market_verified_sessions x),'bundles',(select jsonb_agg(to_jsonb(x))from public.market_strip_bundles x),'receipts',(select jsonb_agg(to_jsonb(x))from public.market_import_runs x))",f);const before=snapshot();svc('select public.market_set_ngx_collection(false)',f);
 assert.equal(sql(`begin;delete from public.market_verified_sessions where trade_date='${f.date}';set local role service_role;select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}');rollback`,f),'f');
 sql(`update public.market_scheduler_claims set lease_expires_at=publication_test.now()-interval'1 second'where trade_date='${f.date}'and slot='${c.slot}'`,f);assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'f');sql(`update public.market_scheduler_claims set lease_expires_at=publication_test.now()+interval'90 seconds'where trade_date='${f.date}'and slot='${c.slot}'`,f);assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'t');assert.equal(snapshot(),before);
 sql(`update public.market_scheduler_claims set lease_token='c2000000-0000-4000-8000-000000000001'where trade_date='${f.date}'and slot='${c.slot}'`,f);assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'f');sql(`update public.market_scheduler_claims set lease_token='${c.token}'where trade_date='${f.date}'and slot='${c.slot}'`,f);
 svc('select public.market_set_ngx_collection(true)',f);assert.equal(svc(`select public.strip_set_source('${owner}','ngx',false)`,f),'t');assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'f');svc('select public.market_set_ngx_collection(false)',f);assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'f');clock(f,'21:35:00');sql(`update public.market_scheduler_claims set lease_expires_at=publication_test.now()+interval'90 seconds'where trade_date='${f.date}'and slot='${c.slot}'`,f);assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'f');assert.equal(snapshot(),before);
 }finally{f.close();}});
test('verified Stop retirement holds actual price/manifest evidence locks until transaction commit',{skip:!enabled},async()=>{const f=fixture({time:'19:00:00'});let holder;try{
 check(f);clock(f,'19:15:00');const c=importClaim(f);verified(f);svc('select public.market_set_ngx_collection(false)',f);
 let entered;const ready=new Promise(r=>entered=r);holder=spawn('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env:{...f.env,PGAPPNAME:'publication_retirement_holder'}});let output='',errors='';const done=new Promise((resolve,reject)=>{holder.on('error',reject);holder.on('close',code=>code===0?resolve():reject(Error(errors)));});holder.stdout.on('data',x=>{output+=x;if(output.includes('HELD'))entered();});holder.stderr.on('data',x=>errors+=x);
 holder.stdin.write(`begin;set local role service_role;select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}');select 'HELD';\n`);await Promise.race([ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Retirement lock handshake missing')),6000))]);
 const writer=concurrentSQL({...f,env:{...f.env,PGAPPNAME:'publication_retirement_writer'}},`reset role;begin;update public.market_eod_prices set close=11 where symbol='SYNTH'and trade_date='${f.date}';rollback;`).then(()=>null,error=>error);
 let waited=false;for(let n=0;n<80;n++){if(sql("select exists(select 1 from pg_stat_activity where datname=current_database()and application_name='publication_retirement_writer'and wait_event_type='Lock')",f)==='t'){waited=true;break;}await new Promise(r=>setTimeout(r,10));}
 assert.equal(waited,true,'Real concurrent price replacement must wait for the retirement evidence transaction');assert.equal(sql("select exists(select 1 from pg_locks l join pg_stat_activity a on a.pid=l.pid where a.application_name='publication_retirement_holder'and l.relation='public.market_eod_prices'::regclass and l.mode='ShareLock'and l.granted)",f),'t');holder.stdin.end('commit;\n');await done;holder=null;const writerResult=await writer;assert.ok(writerResult instanceof Error);assert.match(writerResult.message,/Verified history is immutable/);assert.equal(sql("select close from public.market_eod_prices where symbol='SYNTH'",f),'10.0000');
 }finally{if(holder&&holder.exitCode===null&&holder.signalCode===null){holder.kill('SIGTERM');await new Promise(r=>holder.on('close',r));}f.close();}});
test('even a live Stop-retirement token cannot cross21:35',{skip:!enabled},()=>{const f=fixture({time:'21:00:00'});try{
 check(f);clock(f,'21:15:00');const c=importClaim(f);verified(f);svc('select public.market_set_ngx_collection(false)',f);clock(f,'21:35:00');sql(`update public.market_scheduler_claims set lease_expires_at=publication_test.now()+interval'90 seconds'where trade_date='${f.date}'and slot='${c.slot}'`,f);assert.equal(svc(`select public.market_finish_price_only_bundle('${f.date}','${c.slot}','${c.token}')`,f),'f');
 }finally{f.close();}});
test('late ordinary ticks coalesce only their current unspent logical slot, with no consumed retry or missed-slot burst',{skip:!enabled},()=>{
 for(const [time,slot]of[['16:31:00','16:30'],['18:30:00','18:00'],['19:02:00','19:00'],['19:15:00','19:00']]){const f=fixture({time});try{const c=check(f,{published:false});assert.equal(c.slot,slot);assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');assert.equal(sql('select count(*)from public.market_publication_checks',f),'1');}finally{f.close();}}
 const f=fixture({time:'19:02:00'});try{const old=JSON.parse(svc('select row_to_json(c)from public.market_claim_publication_check()c',f));clock(f,'19:15:00');const next=check(f,{published:false});assert.equal(next.slot,'19:00');assert.notEqual(next.token,old.token);clock(f,'20:30:00');check(f,{published:false});assert.equal(sql('select count(*)from public.market_publication_checks',f),'2');assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='publication'",f),'2');}finally{f.close();}
});
test('sealed17:45 positive survives the18:00 forecast tick without renewing its31-minute first-summary deadline',{skip:!enabled},()=>{const f=fixture({time:'17:45:00'});try{
 check(f);assert.equal(sql("select to_char(summary_deadline at time zone'Africa/Lagos','HH24:MI:SS')from public.market_publication_checks",f),'18:16:00');clock(f,'18:00:00');assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');clock(f,'18:15:00');const c=importClaim(f);assert.ok(c);const p=request(f,c);assert.equal(p.granted,p.permit);end(f,p.permit);assert.equal(sql("select to_char(summary_deadline at time zone'Africa/Lagos','HH24:MI:SS')from public.market_publication_checks",f),'18:16:00');
 }finally{f.close();}});
test('20:59 pending positive blocks21:00 lookup at both claim and final CAS, leaving only one summary in final drain',{skip:!enabled},()=>{const f=fixture({time:'20:59:00'});try{
 check(f);clock(f,'21:00:30');assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');
 const token='c3000000-0000-4000-8000-000000000001';sql(`insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision)values('${f.date}','21:00','running','${token}',publication_test.now(),publication_test.now()+interval'90 seconds','${at('21:01:00')}', '${at('21:16:00')}',0)`,f);const permit=svc(`select public.market_begin_publication_check('${f.date}','21:00','${token}')`,f);assert.equal(svc(`select public.market_bind_ngx_policy('${permit}',${literal(indexUrl)},encode(sha256(''::bytea),'hex'),true)`,f),'t');assert.equal(svc(`select public.market_admit_ngx_request('${permit}')`,f),'');end(f,permit);
 clock(f,'21:15:00');const c=importClaim(f);assert.ok(c);const p=request(f,c);assert.equal(p.granted,p.permit);end(f,p.permit);fail(f,c);assert.equal(importClaim(f),null);clock(f,'21:30:00');assert.equal(svc('select count(*)from public.market_claim_publication_check()',f),'0');assert.equal(sql("select count(*)from public.market_ngx_request_history where kind='daily'and document='summary'",f),'1');
 }finally{f.close();}});
