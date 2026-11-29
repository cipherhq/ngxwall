import test from 'node:test';
import assert from 'node:assert/strict';
import {officialSummaryUrl,parseOfficialSummary} from '../lib/market/official-parser.mjs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
const header='Prices for Securities Traded as of 20/11/2026\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n';
const line='1 ALPHA PLC 1,690,503.71 38.25 -1.03 910 6,611,332';
const names=new Map([['ALPHA PLC',[{symbol:'ALPHA',sector:'Banking'}]]]);
test('official EOD parser keeps units, null unavailable OHLC, and exact matching',()=>{
  const rows=parseOfficialSummary(header+line+'\nEQUITIES TOTALS 910 6,611,332','2026-11-20',names,new Set(['ALPHA']));
  assert.equal(rows[0].marketCap,1_690_503_710_000);assert.equal(rows[0].close,38.25);assert.equal(rows[0].volume,6_611_332);assert.equal(rows[0].open,null);
  assert.ok(officialSummaryUrl('2026-11-20').endsWith('20-11-2026.pdf'));
});
test('official EOD parser rejects guessed identity, malformed rows and dates',()=>{
  assert.throws(()=>parseOfficialSummary(header+line,'2026-11-20',new Map(),new Set(['ALPHA'])),/Unmapped/);
  assert.throws(()=>parseOfficialSummary(header+line,'2026-11-20',new Map([['ALPHA PLC',[{symbol:'A'},{symbol:'B'}]]]),new Set(['ALPHA'])),/ambiguous/);
  assert.throws(()=>parseOfficialSummary(header+'1 unknown invalid','2026-11-20',names,new Set(['ALPHA'])),/Unsupported/);
  assert.throws(()=>parseOfficialSummary(header+line,'2026-11-21',names,new Set(['ALPHA'])),/date/);
  assert.throws(()=>officialSummaryUrl('2026-02-30'));
});

test('summary requires consecutive rows and matching end-of-equities totals',()=>{
 const footer='\nEQUITIES TOTALS 910 6,611,332';
 assert.throws(()=>parseOfficialSummary(header+line,'2026-11-20',names,new Set(['ALPHA'])),/Incomplete/);
 assert.throws(()=>parseOfficialSummary(header+line+'\nEQUITIES TOTALS 910 6,611,333','2026-11-20',names,new Set(['ALPHA'])),/totals/);
 assert.throws(()=>parseOfficialSummary(header+line.replace(/^1 /,'2 ')+footer,'2026-11-20',names,new Set(['ALPHA'])),/incomplete/);
 const fundHeader='S/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME';
 const fundMap=new Map([...names,['FUND PLC',[{symbol:'FUND'}]]]);
 const fund='2 FUND PLC 100.00 10.00 - 0 0';
 assert.throws(()=>parseOfficialSummary(header+line+footer,'2026-11-20',fundMap,new Set(['ALPHA','FUND'])),/Incomplete/);
 assert.throws(()=>parseOfficialSummary(header+line+footer,'2026-11-20',names,undefined),/universe/);
 assert.equal(parseOfficialSummary(header+line+'\n'+fundHeader+'\n'+fund+footer,'2026-11-20',fundMap,new Set(['ALPHA','FUND'])).length,2);
 const etp='\nPrice List (ETP)\nS/N SECTOR MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 TEST ETF 100.00 10.00 - 1 1';
 assert.equal(parseOfficialSummary(header+line+'\n'+fundHeader+'\n'+fund+footer+etp,'2026-11-20',fundMap,new Set(['ALPHA','FUND'])).length,2);
 assert.throws(()=>parseOfficialSummary(header+line+'\n'+fundHeader+'\n'+fund+'\nPrice List (ETP)','2026-11-20',fundMap,new Set(['ALPHA','FUND'])),/totals/);
});
test('EOD schedule uses WAT and only verified trading days',async()=>{
  const {eodSlot}=await import('../lib/market/schedule.mjs');
  assert.deepEqual(eodSlot(new Date('2026-11-27T15:30:00Z'),true),{date:'2026-11-27',slot:'16:30'});
  assert.deepEqual(eodSlot(new Date('2026-11-27T16:00:00Z'),true),{date:'2026-11-27',slot:'17:00'});
  assert.deepEqual(eodSlot(new Date('2026-11-27T17:00:00Z'),true),{date:'2026-11-27',slot:'18:00'});
  assert.equal(eodSlot(new Date('2026-11-27T15:30:00Z'),false),null);
  assert.equal(eodSlot(new Date('2026-11-27T14:00:00Z'),true),null);
  assert.deepEqual(eodSlot(new Date('2026-11-27T15:34:59Z'),true),{date:'2026-11-27',slot:'16:30'});
  assert.equal(eodSlot(new Date('2026-11-27T15:35:00Z'),true),null);
});
test('NGX downloader uses identified requests, bounded exponential retries and a fixed source',async()=>{
 const {downloadNgxPdf}=await import('../lib/market/download.mjs'); const url=officialSummaryUrl('2026-11-20'); let calls=0; const delays=[];
 const fetcher=async (input,init)=>{calls++;assert.equal(input,url);assert.equal(init.redirect,'error');assert.match(init.headers['User-Agent'],/ngxwall/); if(calls<3)return new Response('',{status:503});return new Response('%PDF-test',{status:200});};
 assert.equal(new TextDecoder().decode(await downloadNgxPdf(url,fetcher,async n=>delays.push(n))),'%PDF-test');
 assert.deepEqual(delays,[1000,2000]);assert.equal(calls,3);
 await assert.rejects(()=>downloadNgxPdf('https://evil.example/file.pdf',fetcher,async()=>{}),/Invalid NGX URL/);
 await assert.rejects(()=>downloadNgxPdf(url,async()=>new Response('not a PDF'),async()=>{}),/Invalid NGX PDF/);
});

test('automated importer fails closed before downloading without a verified complete universe',async()=>{
 let downloads=0,failures=0;
 const query={select(){return this},eq(){return this},maybeSingle:async()=>({data:{enabled:true,is_trading_day:true},error:null}),limit:async()=>({data:[{name:'ALPHA PLC',symbol:'ALPHA',sector:'Banking'}],error:null}),insert:async value=>{assert.equal(value.status,'failed');failures++;return {error:null}}};
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>({from:()=>query})},'./official-parser.mjs':{officialSummaryUrl,parseOfficialSummary},'./validation.mjs':{isEodDateReady:()=>true},'./download.mjs':{downloadNgxPdf:async()=>{downloads++;throw Error('should not download')}}};
 const compiled=ts.transpileModule(readFileSync(new URL('../lib/market/official.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exp={};runInNewContext(`(function(exports,require){${compiled}})`,{Map,Set,URL,Error,console})(exp,name=>{if(!(name in deps))throw Error(name);return deps[name]});
 await assert.rejects(exp.importOfficialEod('2026-11-20'),/Authoritative NGX universe unavailable/);assert.equal(downloads,0);assert.equal(failures,1);
});
