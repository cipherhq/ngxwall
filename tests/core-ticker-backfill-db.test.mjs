import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('backfill is idempotent, preserves original tag and closes direct update access',{skip:process.env.TICKER_DISPOSABLE!=='1'},()=>{
 if(!process.env.PGDATABASE?.includes('disposable'))throw Error('Disposable database required');
 const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./core-ticker-backfill-fixture.sql',import.meta.url))],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 assert.match(result.stdout,/(^|\n)1\n0\n/);
 assert.match(result.stdout,/\[\]\|\[\{"symbol": "TESTBACK", "direction": "neutral"\}\]/);
});
