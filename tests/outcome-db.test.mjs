import test from'node:test';import assert from'node:assert/strict';import{spawn,spawnSync}from'node:child_process';
const enabled=process.env.OUTCOME_DISPOSABLE==='1';
const command=(cmd,args,env=process.env)=>{const r=spawnSync(cmd,args,{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);return r.stdout.trim();};
const query=(sql,env)=>command('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',sql],env);
const parallel=(sql,env)=>new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',sql],{env});let output='',error='';c.stdout.on('data',x=>output+=x);c.stderr.on('data',x=>error+=x);c.on('error',reject);c.on('exit',code=>resolve({code,output:output.trim(),error}));});
function database(label){const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');const name=`outcomes_${process.pid}_${label}_disposable`;command('createdb',['-T',base,name]);const env={...process.env,PGDATABASE:name};query('update public.outcome_job_state set token=null,lease_until=null,last_finished=null',env);return{name,env};}
for(const suite of['engine','private','jobs','cohorts','corrections'])test(`actual outcome ${suite} SQL regression`,{skip:!enabled},()=>{const{name,env}=database(suite);try{command('psql',['-X','-v','ON_ERROR_STOP=1','-f',`supabase/tests/outcomes_${suite}.sql`],env);}finally{command('dropdb',[name]);}});
test('concurrent outcome admissions and completions are single-writer; crashed lease is fenced',{skip:!enabled},async()=>{const{name,env}=database('races');try{
 const claims=await Promise.all([parallel('select public.outcome_claim_job()',env),parallel('select public.outcome_claim_job()',env)]);assert.ok(claims.every(x=>x.code===0),JSON.stringify(claims));assert.equal(claims.filter(x=>x.output).length,1);
 const stale=claims.find(x=>x.output).output;query("update public.outcome_job_state set lease_until=clock_timestamp()-interval'1 second'",env);const token=query('select public.outcome_claim_job()',env);assert.notEqual(token,stale);
 const rejected=await parallel(`select public.outcome_run_job('${stale}')`,env);assert.notEqual(rejected.code,0);assert.match(rejected.error,/lease unavailable/);
 const runs=await Promise.all([parallel(`select public.outcome_run_job('${token}')`,env),parallel(`select public.outcome_run_job('${token}')`,env)]);assert.equal(runs.filter(x=>x.code===0).length,1,JSON.stringify(runs));assert.equal(query('select token is null and lease_until is null and last_finished is not null from public.outcome_job_state',env),'t');
 assert.equal(query("select count(*)from public.outcome_calls",env),'0');
}finally{command('dropdb',[name]);}});
