import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('reviewed corrections preserve source data, roles, and replay safely',{skip:process.env.TICKER_DISPOSABLE!=='1'},()=>{
 if(!process.env.PGDATABASE?.includes('disposable'))throw Error('Disposable database required');
 const result=spawnSync('psql',['-X','-qAt','-v','ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./reviewed-alias-correction-fixture.sql',import.meta.url))],{encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
});
