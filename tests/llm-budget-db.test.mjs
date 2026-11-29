import test from 'node:test';import assert from 'node:assert/strict';import {spawn,spawnSync} from 'node:child_process';
// Explicitly opt-in and disposable-only; no real provider requests or billing.
test('parallel SQL reservations never exceed cap and RPC rights remain closed',{skip:process.env.LLM_BUDGET_DISPOSABLE!=='1'},async()=>{
 const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');
 const name=`llm_race_${process.pid}_disposable`;
 const run=(cmd,args,env=process.env)=>{const r=spawnSync(cmd,args,{encoding:'utf8',env});assert.equal(r.status,0,r.stderr);return r.stdout;};
 run('createdb',['-T',base,name]);const env={...process.env,PGDATABASE:name};
 try{
  run('psql',['-X','-v','ON_ERROR_STOP=1','-c',`insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('40000000-0000-4000-8000-000000000001','Synthetic','synthetic',now(),now());
   insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) select ('50000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','40000000-0000-4000-8000-000000000001','Synthetic'||n,'https://punchng.com/synthetic-'||n,now(),lpad(n::text,64,'0') from generate_series(1,2)n;
   update public.llm_settings set daily_cap_micro=421591;`],env);
  const reserve=n=>new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',`begin;select coalesce(public.llm_reserve('50000000-0000-4000-8000-${String(n).padStart(12,'0')}','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard')::text,'DENIED');select pg_sleep(0.3);commit;`],{env});let out='',err='';c.stdout.on('data',v=>out+=v);c.stderr.on('data',v=>err+=v);c.on('error',reject);c.on('exit',code=>code===0?resolve(out):reject(Error(err)));});
  const results=await Promise.all([reserve(1),reserve(2)]);assert.equal(results.filter(x=>x.includes('DENIED')).length,1);assert.equal(results.filter(x=>/[0-9a-f]{8}-[0-9a-f]{4}-/.test(x)).length,1);
  const exposure=run('psql',['-X','-At','-c',"select committed_micro+reserved_micro from public.llm_days where wat_day=(now() at time zone 'Africa/Lagos')::date"],env).trim();assert.equal(exposure,'421591');
 }finally{run('dropdb',[name]);}
});
