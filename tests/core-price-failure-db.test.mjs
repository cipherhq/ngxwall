import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

test('fenced failure completion stores a safe stage, reason and input identity', {skip:process.env.CORE_PRICE_DISPOSABLE!=='1'},()=>{
 assert.match(process.env.PGDATABASE??'',/disposable/);
 const migration=readFileSync(new URL('../supabase/migrations/20261202030103_core_price_failure_diagnostics.sql',import.meta.url),'utf8');
 const sql=`begin;\n${migration}\ninsert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at)values('NGX','2040-01-02','16:30','running','13f57fd7-99a5-49e2-97bb-79ee765bb6e1',clock_timestamp()+interval '5 minutes');\nupdate public.market_feature_flags set enabled=true where name='ngx_collection_enabled';\ninsert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at)values('NGX','2040-01-03','16:30','running','23f57fd7-99a5-49e2-97bb-79ee765bb6e1',clock_timestamp()+interval '5 minutes');\nset local role service_role;\nselect public.market_bundle_price_failed_diagnosed('2040-01-03','16:30','23f57fd7-99a5-49e2-97bb-79ee765bb6e1','summary_download','source_http 404');\nselect public.market_finish_scheduler_slot_diagnosed('2040-01-02','16:30','13f57fd7-99a5-49e2-97bb-79ee765bb6e1','https://doclib.ngxgroup.com/test.pdf','summary_download','source_http 404');\nreset role;\nselect failure_stage||'|'||failure_reason||'|'||input_id from public.market_import_runs where input_id='2040-01-03:16:30';\nselect failure_stage||'|'||failure_reason||'|'||input_id from public.market_import_runs where source_url='https://doclib.ngxgroup.com/test.pdf';\nrollback;`;
 const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',env:process.env});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/summary_download\|source_http 404\|2040-01-03:16:30/);
 assert.match(result.stdout,/summary_download\|source_http 404\|2040-01-02:16:30/);
});
