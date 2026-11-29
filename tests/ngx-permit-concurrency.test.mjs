import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

// Only run with an explicitly opted-in disposable DB and the migrations
// installed. Use libpq PG* variables for the connection; no secrets in argv.
const enabled = process.env.NGX_PERMIT_DISPOSABLE_DATABASE === '1';
function sql(query) {
  return new Promise((resolve,reject)=>{
    const child=spawn('psql',['-X','-q','-A','-t','-v','ON_ERROR_STOP=1'],{env:process.env,stdio:['pipe','pipe','pipe']});
    let out='',err='';child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
    child.stdout.on('data',x=>{out+=x});child.stderr.on('data',x=>{err+=x});
    child.on('error',reject);child.on('close',code=>code===0?resolve(out.trim()):reject(new Error(`psql exited ${code}: ${err}`)));child.stdin.end(query);
  });
}
const url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2001-01-2025.pdf';
const put=token=>`select public.market_put_ngx_document('${token}'::uuid,'${url}','JVBERi0=','${'a'.repeat(64)}',null,null);`;
const admit=token=>`select public.market_admit_ngx_request('${token}'::uuid);`;
const beginPermit=(date,slot,lease)=>`select public.market_begin_ngx_request('${date}','${slot}','${lease}'::uuid);`;
const claim=(date,slot='16:30')=>sql(`select public.market_claim_scheduler_slot('${date}','${slot}');`);

test('permit internals and cache writes are not exposed to client roles', {skip:!enabled,timeout:60000},async()=>{
 assert.equal(await sql("select has_table_privilege('anon','public.market_ngx_request_permits','select') or has_table_privilege('authenticated','public.market_ngx_request_permits','select') or has_table_privilege('service_role','public.market_document_cache','insert') or has_function_privilege('anon','public.market_begin_ngx_request(date,text,uuid)','execute') or has_function_privilege('authenticated','public.market_put_ngx_document(uuid,text,text,text,text,text)','execute');"),'f');
});

test('stop drains admitted HTTP and cache writes and blocks later requests', {skip:!enabled,timeout:60000},async()=>{
 let token;const date='2025-12-01';
 try {
  assert.equal(await sql('select public.market_set_ngx_collection(true);'),'enabled');
  const lease=await claim(date);token=await sql(beginPermit(date,'16:30',lease));
  assert.match(token,/^[0-9a-f-]{36}$/);
  assert.equal(await sql(admit(token)),token);assert.equal(await sql(admit(token)),'','a permit authorizes at most one request');
  assert.equal(await sql('select public.market_set_ngx_collection(false);'),'draining');
  assert.equal(await sql(beginPermit(date,'16:30',lease)),'');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'draining');
  await assert.rejects(sql('select public.market_set_ngx_collection(true);'),/draining/);
  // An admitted request may finish, but cache writes after stop are denied.
  await assert.rejects(sql(put(token)),/collection is disabled/);
  assert.equal(await sql('select public.market_ngx_collection_state();'),'draining');
  assert.equal(await sql(`select public.market_end_ngx_request('${token}'::uuid);`),'t');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
  await sql('select public.market_set_ngx_collection(true);');
  await assert.rejects(sql(put(token)),/permit missing/);
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_document_cache where source_url='${url}'; delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});

test('simultaneous permit and stop cannot yield a completed stop with a live permit', {skip:!enabled,timeout:60000},async()=>{
 let token;const date='2025-12-02';
 try {
  await sql('select public.market_set_ngx_collection(true);');
  // The permit transaction holds the flag lock open after admission, forcing
  // the simultaneous stop to wait until the permit is visible.
  const lease=await claim(date);
  const acquiring=sql(`begin; ${beginPermit(date,'16:30',lease)} select pg_sleep(1); commit;`);
  const stopping=new Promise(resolve=>setTimeout(resolve,200)).then(()=>sql('select public.market_set_ngx_collection(false);'));
  const result=await Promise.all([acquiring,stopping]);token=result[0];
  assert.match(token,/^[0-9a-f-]{36}$/);assert.equal(result[1],'draining');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'draining');
  assert.equal(await sql(`select public.market_end_ngx_request('${token}'::uuid);`),'t');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});

test('stop remains draining while an admitted cache write is in flight', {skip:!enabled,timeout:60000},async()=>{
 let token;const date='2025-12-03';
 try {
  await sql('select public.market_set_ngx_collection(true);');
  const lease=await claim(date);token=await sql(beginPermit(date,'16:30',lease));
  assert.equal(await sql(admit(token)),token);
  const writing=sql(`begin; ${put(token)} select pg_sleep(1); commit;`);
  await new Promise(resolve=>setTimeout(resolve,200));
  const stopping=sql('select public.market_set_ngx_collection(false);');
  const releasing=sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  assert.equal(await Promise.race([stopping.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),150))]),false,'stop must wait for the active cache transaction');
  assert.equal(await Promise.race([releasing.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),150))]),false,'permit release must wait for its cache write');
  await writing;assert.equal(await releasing,'t');assert.ok(['draining','stopped'].includes(await stopping));
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
  await assert.rejects(sql(put(token)),/collection is disabled/);
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_document_cache where source_url='${url}'; delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});

test('stop and outbound admission serialize on the permit row', {skip:!enabled,timeout:60000},async()=>{
 const date='2025-12-06';let token;
 try {
  await sql('select public.market_set_ngx_collection(true);');
  const lease=await claim(date);token=await sql(beginPermit(date,'16:30',lease));
  const admitting=sql(`begin; ${admit(token)} select pg_sleep(1); commit;`);
  const stopping=new Promise(resolve=>setTimeout(resolve,200)).then(()=>sql('select public.market_set_ngx_collection(false);'));
  const [admitted,stopped]=await Promise.all([admitting,stopping]);
  assert.equal(admitted,token);assert.equal(stopped,'draining');
  assert.equal(await sql(admit(token)),'','no new admission after stop commits');
  assert.equal(await sql(`select stopping from public.market_ngx_request_permits where id='${token}'::uuid;`),'t');
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});

test('concurrent permits admit at most one outbound request globally', {skip:!enabled,timeout:60000},async()=>{
 const date='2025-12-07';let first,second;
 try {
  await sql('select public.market_set_ngx_collection(true);');
  const lease=await claim(date);first=await sql(beginPermit(date,'16:30',lease));second=await sql(beginPermit(date,'16:30',lease));
  const outcomes=await Promise.all([sql(`begin; ${admit(first)} select pg_sleep(0.5); commit;`),sql(`begin; ${admit(second)} select pg_sleep(0.5); commit;`)]);
  assert.equal(outcomes.filter(Boolean).length,1);
  assert.ok(outcomes.includes(first) || outcomes.includes(second));
  assert.equal(await sql(`select sum(requests_made) from public.market_ngx_request_permits where id in ('${first}'::uuid,'${second}'::uuid);`),'1');
  assert.equal(await sql('select public.market_set_ngx_collection(false);'),'draining');
  assert.equal(await sql(admit(outcomes[0] ? second : first)),'');
 } finally {
  if(first) await sql(`select public.market_end_ngx_request('${first}'::uuid);`);
  if(second) await sql(`select public.market_end_ngx_request('${second}'::uuid);`);
  await sql(`delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});

test('abandoned permits expire at lease start plus ninety seconds', {skip:!enabled,timeout:60000},async()=>{
 const date='2025-12-05';let token;
 try {
  await sql('select public.market_set_ngx_collection(true);');
  const lease=await claim(date);token=await sql(beginPermit(date,'16:30',lease));
  assert.match(token,/^[0-9a-f-]{36}$/);
  assert.equal(await sql(`select round(extract(epoch from (p.expires_at-c.started_at))) from public.market_ngx_request_permits p join public.market_scheduler_claims c on c.trade_date='${date}' and c.slot='16:30' where p.id='${token}'::uuid;`),'90');
  assert.equal(await sql('select public.market_set_ngx_collection(false);'),'draining');
  await sql(`update public.market_ngx_request_permits set expires_at=clock_timestamp()-interval '1 second' where id='${token}'::uuid;`);
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
  assert.equal(await sql(beginPermit(date,'16:30',lease)),'');
  await sql('select public.market_set_ngx_collection(true);');
  await assert.rejects(sql(put(token)),/permit missing/);
  await sql(`update public.market_scheduler_claims set started_at=clock_timestamp()-interval '91 seconds' where trade_date='${date}' and slot='16:30';`);
  assert.equal(await sql(beginPermit(date,'16:30',lease)),'','old invocation cannot obtain a new permit');
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});

test('expired or superseded lease cannot obtain a new outbound permit', {skip:!enabled,timeout:60000},async()=>{
 const date='2025-12-04';let freshPermit;
 try {
  await sql('select public.market_set_ngx_collection(true);');
  const old=await claim(date);
  assert.match(old,/^[0-9a-f-]{36}$/);
  const first=await sql(beginPermit(date,'16:30',old));
  assert.match(first,/^[0-9a-f-]{36}$/);
  await sql(`select public.market_end_ngx_request('${first}'::uuid);`);
  await sql(`update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval '1 second' where trade_date='${date}' and slot='16:30';`);
  assert.equal(await sql(beginPermit(date,'16:30',old)),'','expired worker must not start another fetch');
  const fresh=await claim(date,'17:00');assert.match(fresh,/^[0-9a-f-]{36}$/);
  const [oldPermit,newPermit]=await Promise.all([sql(beginPermit(date,'16:30',old)),sql(beginPermit(date,'17:00',fresh))]);
  assert.equal(oldPermit,'');freshPermit=newPermit;assert.match(freshPermit,/^[0-9a-f-]{36}$/);
 } finally {
  if(freshPermit) await sql(`select public.market_end_ngx_request('${freshPermit}'::uuid);`);
  await sql(`delete from public.market_scheduler_claims where trade_date='${date}'; select public.market_set_ngx_collection(false);`);
 }
});
