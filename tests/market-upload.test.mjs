import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function load({owner=true, fail=false}={}) {
  let calls=0, alerts=0, failures=0, sectors=0;
  const input=readFileSync(new URL('../app/(protected)/market-import/actions.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const dependencies={
    'next/navigation':{redirect:path=>{throw new Error(`redirect:${path}`);}},
    '@/lib/alerts':{emitAlert:async()=>{alerts++;}},
    '@/lib/auth/supabase':{adminClient:()=>({from:()=>({insert:async()=>{failures++;return {error:null}}})})},
    '@/lib/auth/session':{requireOwner:async()=>{if(!owner)throw new Error('denied');}},
    '@/lib/market/sector-provenance':{applyLatestCachedSectors:async()=>{sectors++;if(fail)throw Error('private diagnostic');return 1;}},
    '@/lib/market/import':{importOwnerCsv:async(csv,source)=>{calls++;if(fail)throw new Error('invalid');assert.equal(csv,'header\nrow');assert.equal(source,'https://doclib.ngxgroup.com/test.csv');return 1;}},
  };
  const require=name=>{if(!(name in dependencies))throw Error(`Unexpected ${name}`);return dependencies[name];};
  const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{File})(exports,require);
  return {refresh:exports.refreshRecordedSectors,sectors:()=>sectors,upload:exports.uploadPrices,calls:()=>calls,alerts:()=>alerts,failures:()=>failures};
}
function form(file,source='https://doclib.ngxgroup.com/test.csv') {const data=new FormData();if(file)data.set('file',file);data.set('source',source);return data;}

test('owner upload calls validated importer and reports the count',async()=>{
  const f=load();await assert.rejects(f.upload(form(new File(['header\nrow'],'prices.csv'))),/redirect:\/market-import\?status=success&count=1/);assert.equal(f.calls(),1);
});
test('non-owner cannot upload or invoke importer',async()=>{
  const f=load({owner:false});await assert.rejects(f.upload(form(new File(['header\nrow'],'prices.csv'))),/denied/);assert.equal(f.calls(),0);
});
test('missing, oversized, and rejected imports fail without leaking details',async()=>{
  const f=load();await assert.rejects(f.upload(form(null)),/redirect:\/market-import\?status=error/);await assert.rejects(f.upload(form(new File(['x'.repeat(900_001)],'large.csv'))),/redirect:\/market-import\?status=error/);assert.equal(f.calls(),0);assert.equal(f.alerts(),2);assert.equal(f.failures(),2);
  const bad=load({fail:true});await assert.rejects(bad.upload(form(new File(['header\nrow'],'prices.csv'))),/redirect:\/market-import\?status=error/);assert.equal(bad.calls(),1);assert.equal(bad.alerts(),1);assert.equal(bad.failures(),1);
});

test('cached sector replay requires owner and reports success or bounded failure without price import',async()=>{
 const denied=load({owner:false});await assert.rejects(denied.refresh(),/denied/);assert.equal(denied.sectors(),0);
 const owner=load();await assert.rejects(owner.refresh(),/status=sectors-ready/);assert.equal(owner.sectors(),1);assert.equal(owner.calls(),0);
 const failed=load({fail:true});await assert.rejects(failed.refresh(),/status=sectors-error/);assert.equal(failed.calls(),0);assert.equal(failed.alerts(),0);
});
