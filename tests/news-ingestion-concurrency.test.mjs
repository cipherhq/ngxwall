import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const execute=promisify(execFile);
async function sql(query){const {stdout}=await execute('psql',['-X','-v','ON_ERROR_STOP=1','-At','-c',query],{env:process.env});return stdout.trim();}
test('concurrent independent workers receive only one source lease',{skip:process.env.NEWS_DISPOSABLE_DATABASE!=='1'},async()=>{
 assert.match(await sql('select current_database()'),/disposable/);
 await sql("update public.news_sources set enabled=true,next_poll_at=clock_timestamp()-interval '1 minute',lease_token=null,lease_expires_at=null where id='nairametrics'");
 try{
  const tokens=await Promise.all([sql("select public.news_claim_source_context('nairametrics')->>'token'"),sql("select public.news_claim_source_context('nairametrics')->>'token'")]);
  assert.equal(tokens.filter(Boolean).length,1);assert.match(tokens.find(Boolean),/^[0-9a-f-]{36}$/);
 }finally{await sql("update public.news_sources set enabled=false,lease_token=null,lease_expires_at=null where id='nairametrics'");}
});
