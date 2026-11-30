import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PUBLISHER_MANIFEST,canonicalPublisherFacts} from '../lib/news/publisher-manifest.mjs';
// Explicit local disposable template only; never resolves production credentials.
const enabled=process.env.PUBLISHER_DB_TESTS==='1';
const migration=readFileSync(new URL('../supabase/migrations/20261130195055_publisher_identity_evidence.sql',import.meta.url),'utf8');
const schema=migration.replace(/select public\.news_apply_publisher_manifest\(\);\s*$/,'');
const quote=s=>"'"+s.replaceAll("'","''")+"'";
let serial=0;
function run(bin,args,env=process.env,input){const r=spawnSync(bin,args,{env,input,encoding:'utf8'});if(r.status!==0)throw Error(r.stderr||r.stdout);return r.stdout.trim();}
const sql=(s,env)=>run('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],env,s);
function reject(s,env,re){const r=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{env,input:s,encoding:'utf8'});assert.notEqual(r.status,0);if(re)assert.match(r.stderr,re);}
function fixture(){
 const template=process.env.PGDATABASE;if(!template?.includes('disposable'))throw Error('Explicit disposable template required');
 const name=`ngx_publishers_${process.pid}_${++serial}_disposable`;run('createdb',['-T',template,name]);const env={...process.env,PGDATABASE:name};
 try{sql(schema,env);}catch(e){run('dropdb',[name]);throw e;}
 return {env,close:()=>run('dropdb',[name])};
}
const apply='select public.news_apply_publisher_manifest();';
test('actual migration promotes exactly two flags atomically and replay preserves immutable proof/timestamps and all other metadata',{skip:!enabled},()=>{
 const f=fixture();try{
  const before=sql("select jsonb_agg(to_jsonb(s)-'independence_verified' order by id) from public.news_sources s",f.env);
  const other=sql("select jsonb_agg(to_jsonb(s) order by id) from public.news_sources s where id not in('punch','nairametrics')",f.env);
  assert.equal(sql(apply,f.env),'2');assert.equal(sql("select count(*) from public.news_sources where independence_verified",f.env),'2');assert.equal(sql('select count(*) from public.news_publisher_verifications',f.env),'2');
  assert.equal(sql("select jsonb_agg(to_jsonb(s)-'independence_verified' order by id) from public.news_sources s",f.env),before);assert.equal(sql("select jsonb_agg(to_jsonb(s) order by id) from public.news_sources s where id not in('punch','nairametrics')",f.env),other);
  const proof=sql('select jsonb_agg(to_jsonb(v) order by source_id) from public.news_publisher_verifications v',f.env);assert.equal(sql(apply,f.env),'0');assert.equal(sql('select jsonb_agg(to_jsonb(v) order by source_id) from public.news_publisher_verifications v',f.env),proof);
  for(const entry of PUBLISHER_MANIFEST){const payload=canonicalPublisherFacts(entry);assert.equal(sql(`select canonical_facts from public.news_publisher_verifications where source_id=${quote(entry.sourceId)}`,f.env),payload);assert.equal(sql(`select normalized_fact_sha256 from public.news_publisher_verifications where source_id=${quote(entry.sourceId)}`,f.env),createHash('sha256').update(payload).digest('hex'));}
  assert.equal(sql("select bool_and(evidence_kind='research_excerpt' and body_sha256 is null and reviewer_identity='/root/r2_data_spec' and spec_version='data-readiness-A-v1' and verified_at<=clock_timestamp()) from public.news_publisher_verifications",f.env),'t');
  assert.equal(sql("select relrowsecurity from pg_class where oid='public.news_publisher_verifications'::regclass",f.env),'t');
  for(const role of ['anon','authenticated','service_role','ai_proposer','auto_approver']){
   for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE'])assert.equal(sql(`select has_table_privilege('${role}','public.news_publisher_verifications','${privilege}')`,f.env),'f');
   reject(`set role ${role};${apply}`,f.env,/permission denied/);
  }
  for(const role of ['anon','authenticated'])reject(`set role ${role};select * from public.news_publisher_verifications;`,f.env,/permission denied/);
  assert.equal(sql('set role service_role;select count(*) from public.news_publisher_verifications;',f.env),'2');
  reject("update public.news_publisher_verifications set reviewer_identity=reviewer_identity;",f.env,/append only/);reject('delete from public.news_publisher_verifications;',f.env,/append only/);reject('truncate public.news_publisher_verifications;',f.env,/append only/);
 }finally{f.close();}
});
test('identity/unreviewed flag/conflicting evidence fail closed and second-source failure rolls back the first',{skip:!enabled},()=>{
 const f=fixture();try{
  sql("update public.news_sources set publisher_group='known-common-origin' where id='nairametrics';",f.env);reject(apply,f.env,/identity changed/);assert.equal(sql('select count(*) from public.news_publisher_verifications',f.env),'0');assert.equal(sql("select independence_verified from public.news_sources where id='punch'",f.env),'f');
  sql("update public.news_sources set publisher_group='nairametrics',independence_verified=true where id='nairametrics';",f.env);reject(apply,f.env,/expected unverified state/);assert.equal(sql('select count(*) from public.news_publisher_verifications',f.env),'0');assert.equal(sql("select independence_verified from public.news_sources where id='punch'",f.env),'f');
  sql("update public.news_sources set independence_verified=false where id='nairametrics';",f.env);
  const conflicting=canonicalPublisherFacts(PUBLISHER_MANIFEST[0]).replace('Aboderin','Conflicting');const digest=createHash('sha256').update(conflicting).digest('hex');
  sql(`insert into public.news_publisher_verifications(source_id,manifest_version,publisher_group,evidence_kind,canonical_facts,normalized_fact_sha256,research_date,reviewer_role,reviewer_identity,spec_version) values('punch','data-readiness-publishers-v1','punch','research_excerpt',${quote(conflicting)},'${digest}','2026-11-30','R2 Requirements Validator','/root/r2_data_spec','data-readiness-A-v1');`,f.env);
  reject(apply,f.env,/evidence conflict/);assert.equal(sql("select count(*) from public.news_sources where independence_verified",f.env),'0');assert.equal(sql('select count(*) from public.news_publisher_verifications',f.env),'1');
 }finally{f.close();}
});
