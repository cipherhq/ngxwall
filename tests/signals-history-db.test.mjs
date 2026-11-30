import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
test('actual service role reads only complete verified trading sessions; browser and AI roles denied',{skip:process.env.SIGNALS_DISPOSABLE_DATABASE!=='1'},()=>{
 assert.match(process.env.PGDATABASE??'',/disposable/,'Explicit disposable database required');
 const result=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1'],{input:readFileSync(new URL('../supabase/tests/signals_verified_history.sql',import.meta.url),'utf8'),encoding:'utf8',env:process.env});
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});

test('sector source proof and latest canonical projection reject stale conflicting identity and hash evidence',{skip:process.env.SIGNALS_DISPOSABLE_DATABASE!=='1'},()=>{
 assert.match(process.env.PGDATABASE??'',/disposable/,'Explicit disposable database required');
 const result=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1'],{input:readFileSync(new URL('../supabase/tests/official_sector_provenance.sql',import.meta.url),'utf8'),encoding:'utf8',env:process.env});
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});
