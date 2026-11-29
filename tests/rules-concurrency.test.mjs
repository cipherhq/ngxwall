import test from 'node:test';import assert from 'node:assert/strict';import{spawn,spawnSync}from'node:child_process';import{DEFAULT_RULES}from'../lib/rules/policy.mjs';
test('concurrent rule saves admit only one expected revision',{skip:process.env.STRATEGY_DISPOSABLE!=='1'},async()=>{
 const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');const db=`strategy_${process.pid}_disposable`;
 const run=(command,args,env=process.env)=>{const r=spawnSync(command,args,{encoding:'utf8',env});assert.equal(r.status,0,r.stderr);return r.stdout;};run('createdb',['-T',base,db]);const env={...process.env,PGDATABASE:db};
 try{
 run('psql',['-X','-v','ON_ERROR_STOP=1','-c',"insert into auth.users(id)values('75000000-0000-4000-8000-000000000001');insert into public.app_allowlist(user_id,email,role,status)values('75000000-0000-4000-8000-000000000001','race@synthetic.test','member','active');"],env);
 const attempt=()=>new Promise((resolve,reject)=>{const child=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',`begin;select public.strategy_save_rules('75000000-0000-4000-8000-000000000001','personal',0,'${JSON.stringify(DEFAULT_RULES)}'::jsonb);select pg_sleep(0.2);commit;`],{env});let out='',err='';child.stdout.on('data',x=>out+=x);child.stderr.on('data',x=>err+=x);child.on('error',reject);child.on('exit',code=>resolve({code,out,err}));});
 const result=await Promise.all([attempt(),attempt()]);assert.equal(result.filter(x=>x.code===0).length,1);assert.equal(result.filter(x=>x.err.includes('Rule revision conflict')).length,1);assert.equal(run('psql',['-X','-At','-c',"select count(*) from public.strategy_rule_versions where user_id='75000000-0000-4000-8000-000000000001'"],env).trim(),'1');
 }finally{run('dropdb',[db]);}
});
