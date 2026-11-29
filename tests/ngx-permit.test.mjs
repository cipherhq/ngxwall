import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

test('outbound work holds a permit until completion and fails closed',async()=>{
 let allow=true,releaseOk=true,releases=0,work=0;
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>({async rpc(name,params){
  if(name==='market_begin_ngx_request') return {data:allow?'permitted':null,error:null};
  assert.equal(name,'market_end_ngx_request');assert.equal(params.p_token,'permitted');releases++;return {data:releaseOk,error:null};
 }})}};
 const source=readFileSync(new URL('../lib/market/request-permit.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exp={};runInNewContext(`(function(exports,require){${compiled}})`,{Error})(exp,n=>deps[n]);
 allow=false;await assert.rejects(exp.withNgxRequestPermit(async()=>{work++}),/disabled/);assert.equal(work,0);
 allow=true;assert.equal(await exp.withNgxRequestPermit(async token=>{assert.equal(token,'permitted');work++;return 'done'}),'done');assert.equal(releases,1);
 await assert.rejects(exp.withNgxRequestPermit(async()=>{throw Error('fetch failed')}),/fetch failed/);assert.equal(releases,2);
 releaseOk=false;await assert.rejects(exp.withNgxRequestPermit(async()=>{work++}),/release failed/);assert.equal(releases,3);
});
