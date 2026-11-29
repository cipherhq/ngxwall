import test from'node:test';import assert from'node:assert/strict';import{spawn,spawnSync}from'node:child_process';
const enabled=process.env.PORTFOLIO_DISPOSABLE==='1';
const command=(cmd,args,env=process.env)=>{const r=spawnSync(cmd,args,{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr||r.stdout);return r.stdout.trim();};
const query=(sql,env)=>command('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',sql],env);
const parallel=(sql,env)=>new Promise((resolve,reject)=>{const c=spawn('psql',['-X','-At','-v','ON_ERROR_STOP=1','-c',sql],{env});let output='',error='';c.stdout.on('data',x=>output+=x);c.stderr.on('data',x=>error+=x);c.on('error',reject);c.on('exit',code=>resolve({code,output:output.trim(),error}));});
function database(label){const base=process.env.PGDATABASE;if(!base?.includes('disposable'))throw Error('Disposable template required');const name=`portfolio_${process.pid}_${label}_disposable`;command('createdb',['-T',base,name]);return{name,env:{...process.env,PGDATABASE:name}};}
for(const suite of['portfolio','portfolio_news','portfolio_history','portfolio_release_roles'])test(`actual ${suite} PostgreSQL regression`,{skip:!enabled},()=>{const{name,env}=database(suite);try{command('psql',['-X','-v','ON_ERROR_STOP=1','-f',`supabase/tests/${suite}.sql`],env);}finally{command('dropdb',[name]);}});
test('concurrent current-book writes and captures serialize with expected revisions',{skip:!enabled},async()=>{const{name,env}=database('concurrency');const actor='77100000-0000-4000-8000-000000000001';try{
 query(`insert into auth.users(id)values('${actor}');insert into public.app_allowlist(user_id,email,role,status)values('${actor}','portfolio-race@synthetic.test','member','active')`,env);
 const input="jsonb_build_object('amount','1.01','asOf',(clock_timestamp()at time zone'Africa/Lagos')::date::text,'expectedRevision',null)";
 const races=await Promise.all(Array.from({length:6},()=>parallel(`select public.portfolio_save_revision('${actor}','cash',${input})`,env)));assert.equal(races.filter(x=>x.code===0).length,1,JSON.stringify(races));assert.ok(races.filter(x=>x.code!==0).every(x=>/Stale cash/.test(x.error)));
 assert.equal(query(`select count(*)from public.portfolio_cash_revisions where user_id='${actor}'`,env),'1');
 const rev=races.find(x=>x.code===0).output;const updates=await Promise.all(Array.from({length:6},()=>parallel(`select public.portfolio_save_revision('${actor}','cash',${input.replace("null)",`'${rev}')`)})`,env)));assert.equal(updates.filter(x=>x.code===0).length,1,JSON.stringify(updates));
 query(`insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',(clock_timestamp()at time zone'Africa/Lagos')::date,true)on conflict(market,calendar_date)do update set is_trading_day=true`,env);
 const goal=query(`select public.portfolio_save_revision('${actor}','goal',jsonb_build_object('startValue','1','targetValue','2','startDate','2026-01-01','endDate','2027-12-31','expectedRevision',null))`,env);
 if(query("select(clock_timestamp()at time zone'Africa/Lagos')::time>=time'16:00'",env)==='t'){
  const captures=await Promise.all(Array.from({length:6},()=>parallel(`select public.portfolio_capture_goal('${actor}','${goal}',null)`,env)));assert.equal(captures.filter(x=>x.code===0).length,1,JSON.stringify(captures));assert.equal(query(`select count(*)from public.portfolio_goal_valuations where user_id='${actor}'`,env),'1');
 }
}finally{command('dropdb',[name]);}});
