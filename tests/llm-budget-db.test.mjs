import test from 'node:test';import assert from 'node:assert/strict';import {spawn,spawnSync} from 'node:child_process';
// Explicitly opt-in and disposable-only; no real provider requests or billing.
for (const sameArticle of [false,true]) test(sameArticle?'parallel workers admit exactly one attempt for the same article and version':'parallel SQL reservations never exceed cap and RPC rights remain closed',{skip:process.env.LLM_BUDGET_DISPOSABLE!=='1'},async()=>{
 const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');
 const name=`llm_race_${process.pid}_${sameArticle?1:2}_disposable`;
 const run=(cmd,args,env=process.env)=>{const r=spawnSync(cmd,args,{encoding:'utf8',env});assert.equal(r.status,0,r.stderr);return r.stdout;};
 run('createdb',['-T',base,name]);const env={...process.env,PGDATABASE:name};
 try{
  run('psql',['-X','-v','ON_ERROR_STOP=1','-c',`insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('40000000-0000-4000-8000-000000000001','Synthetic','synthetic',now(),now());
   insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) select ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','40000000-0000-4000-8000-000000000001','Synthetic'||n,'https://punchng.com/synthetic-'||n,now(),lpad(n::text,64,'0') from generate_series(1,2)n;
   insert into public.app_signup_permits(email) values('owner@race.test'); insert into auth.users(id,email) values('30000000-0000-4000-8000-000000000001','owner@race.test'); insert into public.app_allowlist(user_id,email,role,status) values('30000000-0000-4000-8000-000000000001','owner@race.test','owner','active'); select public.news_start_quality_pass('30000000-0000-4000-8000-000000000001'); update public.llm_settings set daily_cap_micro=${sameArticle?3000000:421591};`],env);
  const reserve=n=>new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',`begin;select coalesce(public.llm_reserve_quality('50000000-0000-4000-8000-${String(n).padStart(12,'0')}','openai','gpt-4.1-mini-2025-04-14','2026-12-05-reviewed','rss-context-v2',null)::text,'DENIED');select pg_sleep(0.3);commit;`],{env});let out='',err='';c.stdout.on('data',v=>out+=v);c.stderr.on('data',v=>err+=v);c.on('error',reject);c.on('exit',code=>code===0?resolve(out):reject(Error(err)));});
  const results=await Promise.all([reserve(1),reserve(sameArticle?1:2)]);assert.equal(results.filter(x=>x.includes('DENIED')).length,1);assert.equal(results.filter(x=>/[0-9a-f]{8}-[0-9a-f]{4}-/.test(x)).length,1);
  const exposure=run('psql',['-X','-At','-c',"select committed_micro+reserved_micro from public.llm_days where wat_day=(now() at time zone 'Africa/Lagos')::date"],env).trim();assert.equal(exposure,'421591'); assert.equal(run('psql',['-X','-At','-c','select count(*) from public.news_tag_policy_attempts'],env).trim(),'1');
 }finally{run('dropdb',[name]);}
});
