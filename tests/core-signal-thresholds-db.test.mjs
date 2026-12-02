import test from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
test('configured SQL thresholds enforce real proposal boundaries without a news requirement',{skip:process.env.PAPER_DISPOSABLE!=='1'},()=>{
 if(!process.env.PGDATABASE?.includes('disposable'))throw Error('Disposable database required');
 const r=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1','-f',fileURLToPath(new URL('./core-signal-thresholds.sql',import.meta.url))],{encoding:'utf8',env:process.env});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/ROLLBACK/);
});
