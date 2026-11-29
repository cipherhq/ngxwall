import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {parseInstrumentSetup,parseCalendarSetup} from '../lib/market/setup-parser.mjs';
test('verified setup CSV preserves exact names and rejects ambiguous data',()=>{
 assert.deepEqual(parseInstrumentSetup('symbol,name,sector\nABC,EXAMPLE PLC,Banking\n'),[{symbol:'ABC',name:'EXAMPLE PLC',sector:'Banking'}]);
 assert.deepEqual(parseCalendarSetup('date,is_trading_day\n2026-11-28,false\n2026-11-30,true\n'),[{date:'2026-11-28',isTradingDay:false},{date:'2026-11-30',isTradingDay:true}]);
 for(const bad of ['symbol,name,sector\nABC,EXAMPLE,\nXYZ,EXAMPLE,','symbol,name,sector\nABC,EXAMPLE,\nABC,OTHER,']) assert.throws(()=>parseInstrumentSetup(bad));
 for(const bad of ['date,is_trading_day\n2026-02-30,true','date,is_trading_day\n2026-11-28,yes','date,is_trading_day\n2026-11-28,true\n2026-11-28,false']) assert.throws(()=>parseCalendarSetup(bad));
});
test('setup requires owner and verified official source before service writes',async()=>{
 let owner=true,writes=0,invalidations=0;
 const deps={'server-only':{},'next/cache':{revalidateTag(){invalidations++}},'@/lib/auth/session':{async requireOwner(){if(!owner)throw Error('forbidden')}},'@/lib/auth/supabase':{adminClient:()=>({async rpc(name,args){assert.equal(name,'import_market_setup');assert.equal(args.p_kind,'instruments');writes++;return {data:1,error:null}}})},'./setup-parser.mjs':{parseInstrumentSetup,parseCalendarSetup}};
 const source=readFileSync(new URL('../lib/market/setup.ts',import.meta.url),'utf8');const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exp={};runInNewContext(`(function(exports,require){${compiled}})`,{URL,Error})(exp,n=>deps[n]);
 const csv='symbol,name,sector\nABC,EXAMPLE PLC,Banking';
 owner=false;await assert.rejects(exp.importMarketSetup('instruments',csv,'https://ngxgroup.com/data',true));owner=true;
 await assert.rejects(exp.importMarketSetup('instruments',csv,'https://ngxgroup.com/data',false));
 await assert.rejects(exp.importMarketSetup('instruments',csv,'https://evil.example/',true));
 assert.equal(writes,0);await exp.importMarketSetup('instruments',csv,'https://ngxgroup.com/data',true);assert.equal(writes,1);assert.equal(invalidations,0);
});

test('only the owner can stop or resume automated collection',async()=>{
 let owner=true, rows=true, draining=false, writes=[];
 const deps={
  'next/navigation':{redirect(path){throw Error(`redirect:${path}`)}},
  '@/lib/auth/session':{async requireOwner(){if(!owner)throw Error('forbidden')}},
  '@/lib/market/setup':{},
  '@/lib/auth/supabase':{adminClient:()=>({async rpc(name,payload){assert.equal(name,'market_set_ngx_collection');writes.push(payload);return {data:rows?(draining?'draining':payload.p_enabled?'enabled':'stopped'):null,error:null}}})},
 };
 const source=readFileSync(new URL('../app/(protected)/market-setup/actions.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exp={};runInNewContext(`(function(exports,require){${compiled}})`,{Error})(exp,n=>deps[n]);
 const form=value=>({get(name){return name==='enabled'?value:null}});
 owner=false;await assert.rejects(exp.setCollectionEnabled(form('false')),/forbidden/);assert.equal(writes.length,0);
 owner=true;await assert.rejects(exp.setCollectionEnabled(form('invalid')),/collection=error/);assert.equal(writes.length,0);
 await assert.rejects(exp.setCollectionEnabled(form('false')),/collection=saved/);assert.equal(writes.at(-1).p_enabled,false);
 await assert.rejects(exp.setCollectionEnabled(form('true')),/collection=saved/);assert.equal(writes.at(-1).p_enabled,true);
 draining=true;await assert.rejects(exp.setCollectionEnabled(form('false')),/collection=draining/);draining=false;
 rows=false;await assert.rejects(exp.setCollectionEnabled(form('false')),/collection=error/);
});
