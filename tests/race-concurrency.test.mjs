import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile),url=process.env.RACE_TEST_DATABASE_URL;
const sql=async statement=>(await exec('psql',[url,'-X','-At','-v','ON_ERROR_STOP=1','-c',statement])).stdout.trim();
test('actual concurrent PostgreSQL admission and lease fencing (disposable only)',{skip:!url},async()=>{assert.match(new URL(url).pathname,/stage6_race_disposable$/);const key=`race:${Date.now()}`;try{const claims=await Promise.all(Array.from({length:6},()=>sql(`select public.race_claim_job('${key}')`)));assert.equal(claims.filter(Boolean).length,1);const old=claims.find(Boolean);await sql(`update public.race_job_claims set lease_until=clock_timestamp()-interval '1 second'where job_key='${key}'`);const reclaimed=await Promise.all(Array.from({length:6},()=>sql(`select public.race_claim_job('${key}')`)));assert.equal(reclaimed.filter(Boolean).length,1);const fresh=reclaimed.find(Boolean);assert.notEqual(old,fresh);await assert.rejects(()=>sql(`select public.race_run_job('${key}','${old}')`),/fence expired/);await sql(`select public.race_run_job('${key}','${fresh}')`);assert.equal(await sql(`select public.race_claim_job('${key}')`),'');}finally{await sql(`delete from public.race_job_claims where job_key='${key}'`);}});
