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

test('permit internals and cache writes are not exposed to client roles', {skip:!enabled,timeout:60000},async()=>{
 assert.equal(await sql("select has_table_privilege('anon','public.market_ngx_request_permits','select') or has_table_privilege('authenticated','public.market_ngx_request_permits','select') or has_table_privilege('service_role','public.market_document_cache','insert') or has_function_privilege('anon','public.market_begin_ngx_request()','execute') or has_function_privilege('authenticated','public.market_put_ngx_document(uuid,text,text,text,text,text)','execute');"),'f');
});

test('stop drains admitted HTTP and cache writes and blocks later requests', {skip:!enabled,timeout:60000},async()=>{
 let token;
 try {
  assert.equal(await sql('select public.market_set_ngx_collection(true);'),'enabled');
  token=await sql('select public.market_begin_ngx_request();');
  assert.match(token,/^[0-9a-f-]{36}$/);
  assert.equal(await sql('select public.market_set_ngx_collection(false);'),'draining');
  assert.equal(await sql('select public.market_begin_ngx_request();'),'');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'draining');
  await assert.rejects(sql('select public.market_set_ngx_collection(true);'),/draining/);
  // An already admitted worker can finish its cache write, but stopping is
  // still pending until that worker releases the durable permit.
  await sql(put(token));
  assert.equal(await sql('select public.market_ngx_collection_state();'),'draining');
  assert.equal(await sql(`select public.market_end_ngx_request('${token}'::uuid);`),'t');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
  await assert.rejects(sql(put(token)),/permit missing/);
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_document_cache where source_url='${url}'; select public.market_set_ngx_collection(false);`);
 }
});

test('simultaneous permit and stop cannot yield a completed stop with a live permit', {skip:!enabled,timeout:60000},async()=>{
 let token;
 try {
  await sql('select public.market_set_ngx_collection(true);');
  // The permit transaction holds the flag lock open after admission, forcing
  // the simultaneous stop to wait until the permit is visible.
  const acquiring=sql('begin; select public.market_begin_ngx_request(); select pg_sleep(1); commit;');
  const stopping=new Promise(resolve=>setTimeout(resolve,200)).then(()=>sql('select public.market_set_ngx_collection(false);'));
  const result=await Promise.all([acquiring,stopping]);token=result[0];
  assert.match(token,/^[0-9a-f-]{36}$/);assert.equal(result[1],'draining');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'draining');
  assert.equal(await sql(`select public.market_end_ngx_request('${token}'::uuid);`),'t');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql('select public.market_set_ngx_collection(false);');
 }
});

test('stop remains draining while an admitted cache write is in flight', {skip:!enabled,timeout:60000},async()=>{
 let token;
 try {
  await sql('select public.market_set_ngx_collection(true);');
  token=await sql('select public.market_begin_ngx_request();');
  const writing=sql(`begin; ${put(token)} select pg_sleep(1); commit;`);
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(await sql('select public.market_set_ngx_collection(false);'),'draining');
  const releasing=sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  assert.equal(await Promise.race([releasing.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),150))]),false,'permit release must wait for its cache write');
  await writing;assert.equal(await releasing,'t');
  assert.equal(await sql('select public.market_ngx_collection_state();'),'stopped');
  await assert.rejects(sql(put(token)),/permit missing/);
 } finally {
  if(token) await sql(`select public.market_end_ngx_request('${token}'::uuid);`);
  await sql(`delete from public.market_document_cache where source_url='${url}'; select public.market_set_ngx_collection(false);`);
 }
});
