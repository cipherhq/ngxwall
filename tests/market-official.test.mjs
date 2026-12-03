import test from 'node:test';
import assert from 'node:assert/strict';
import {officialSummaryUrl,officialSharesUrl,parseOfficialSummary,parseOfficialSummaryDetailed,summaryReportDate} from '../lib/market/official-parser.mjs';
import {parseOfficialShares} from '../lib/market/official-shares-parser.mjs';
import {resolveOfficialRecordsDetailed} from '../lib/market/official-universe.mjs';
const header='Prices for Securities Traded as of 20/11/2026\nPrinted 20/11/2026 16:08:43.043\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n';
const line='1 ALPHA PLC 1,690,503.71 38.25 -1.03 910 6,611,332';
const emptyFunds='\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME';
const names=new Map([['ALPHA PLC',[{symbol:'ALPHA',sector:'Banking'}]]]);
test('official EOD parser keeps units, null unavailable OHLC, and exact matching',()=>{
  const rows=parseOfficialSummary(header+line+emptyFunds+'\nEQUITIES TOTALS 910 6,611,332','2026-11-20',names,new Set(['ALPHA']));
  assert.equal(rows[0].marketCap,1_690_503_710_000);assert.equal(rows[0].close,38.25);assert.equal(rows[0].volume,6_611_332);assert.equal(rows[0].open,null);
  assert.ok(officialSummaryUrl('2026-11-20').endsWith('20-11-2026.pdf'));
});
test('same-day official shares resolve the actual 30-character DANGREF truncation only when unique',async()=>{
 const prefix='DANGOTE PETROLEUM REFINERY AND',full='DANGOTE PETROLEUM REFINERY AND PETROCHEMICALS FZE';
 assert.equal(prefix.length,30);
 const text=header+line.replace('ALPHA PLC',prefix)+emptyFunds+'\nEQUITIES TOTALS 910 6,611,332';
 const current={names:new Map([[full,[{symbol:'DANGREF',sector:null}]]]),symbols:new Set(['DANGREF']),reportDate:'2026-11-20'};
 let requests=0;const fetchUniverse=async()=>{requests++;return current;};
 const result=await resolveOfficialRecordsDetailed({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:current,fetchUniverse});
 assert.equal(result.records[0].symbol,'DANGREF');assert.equal(result.records[0].name,full);assert.equal(requests,0);
 const stale={...current,reportDate:'2026-11-19'};
 assert.equal((await resolveOfficialRecordsDetailed({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:stale,fetchUniverse})).records[0].name,full);assert.equal(requests,1);
 await assert.rejects(()=>resolveOfficialRecordsDetailed({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:null,fetchUniverse:async()=>stale}),/Unmapped/);
 const ambiguous={...current,names:new Map([...current.names,[prefix+' OTHER COMPANY',[{symbol:'OTHER',sector:null}]]]),symbols:new Set(['DANGREF','OTHER'])};
 await assert.rejects(()=>resolveOfficialRecordsDetailed({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:ambiguous,fetchUniverse}),/Ambiguous/);
 assert.equal(requests,1);
 const short=text.replace(prefix,prefix.slice(0,29));
 await assert.rejects(()=>resolveOfficialRecordsDetailed({text:short,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:null,fetchUniverse}),/Unmapped/);
 const exact={names:new Map([[prefix,[{symbol:'DANGREF',sector:null}]],[full,[{symbol:'OTHER',sector:null}]]]),symbols:new Set(['DANGREF']),reportDate:'2026-11-20'};
 assert.equal((await resolveOfficialRecordsDetailed({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:exact,fetchUniverse})).records[0].name,prefix);
 await assert.rejects(()=>resolveOfficialRecordsDetailed({text:text.replace('EQUITIES TOTALS 910','EQUITIES TOTALS 911'),date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:current,fetchUniverse}),/totals/);
});
test('validated skipped-fund count is separate from imported rows',()=>{
 const funds='\n2 ZERO FUND 100.00 10.00 - 0 0\n3 ACTIVE FUND 100.00 10.00 - 1 20';
 const result=parseOfficialSummaryDetailed(header+line+emptyFunds+funds+'\nEQUITIES TOTALS 911 6,611,352','2026-11-20',names,new Set(['ALPHA']));
 assert.equal(result.records.length,1);assert.equal(result.mutualFundsSkipped,2);assert.equal(result.records[0].symbol,'ALPHA');
 assert.throws(()=>parseOfficialSummaryDetailed(header+line+emptyFunds+funds+'\nEQUITIES TOTALS 910 6,611,332','2026-11-20',names,new Set(['ALPHA'])),/totals/);
});
test('market capitalization converts decimal millions exactly before database persistence',()=>{
 const cases=[['131,072.01',131_072_010_000],['131,072.02',131_072_020_000],['131,072.04',131_072_040_000],['131,072.05',131_072_050_000],['131,072.08',131_072_080_000]];
 for(const [source,expected] of cases){
  const text=header+line.replace('1,690,503.71',source)+emptyFunds+'\nEQUITIES TOTALS 910 6,611,332';
  const [row]=parseOfficialSummary(text,'2026-11-20',names,new Set(['ALPHA']));
  assert.equal(row.marketCap,expected);assert.equal(Number.isSafeInteger(row.marketCap),true);
 }
 const overflow=header+line.replace('1,690,503.71','9,007,199,254.75')+emptyFunds+'\nEQUITIES TOTALS 910 6,611,332';
 assert.throws(()=>parseOfficialSummary(overflow,'2026-11-20',names,new Set(['ALPHA'])),/market cap/);
});
test('official EOD parser rejects guessed identity, malformed rows and dates',()=>{
  assert.throws(()=>parseOfficialSummary(header+line,'2026-11-20',new Map(),new Set(['ALPHA'])),/Unmapped/);
  assert.throws(()=>parseOfficialSummary(header+line,'2026-11-20',new Map([['ALPHA PLC',[{symbol:'A'},{symbol:'B'}]]]),new Set(['ALPHA'])),/ambiguous/i);
  assert.throws(()=>parseOfficialSummary(header+'1 unknown invalid','2026-11-20',names,new Set(['ALPHA'])),/Unsupported/);
  assert.throws(()=>parseOfficialSummary(header+line,'2026-11-21',names,new Set(['ALPHA'])),/date/);
  assert.throws(()=>parseOfficialSummary(header.replace('16:08:43','15:59:43')+line+emptyFunds+'\nEQUITIES TOTALS 910 6,611,332','2026-11-20',names,new Set(['ALPHA'])),/post-close/);
  assert.throws(()=>officialSummaryUrl('2026-02-30'));
});

test('summary requires consecutive rows and matching end-of-equities totals',()=>{
 const footer=emptyFunds+'\nEQUITIES TOTALS 910 6,611,332';
 assert.throws(()=>parseOfficialSummary(header+line,'2026-11-20',names,new Set(['ALPHA'])),/Incomplete/);
 assert.throws(()=>parseOfficialSummary(header+line+'\nEQUITIES TOTALS 910 6,611,333','2026-11-20',names,new Set(['ALPHA'])),/totals/);
 assert.throws(()=>parseOfficialSummary(header+line.replace(/^1 /,'2 ')+footer,'2026-11-20',names,new Set(['ALPHA'])),/incomplete/);
 const fund='2 FUND PLC 100.00 10.00 - 0 0';
 assert.throws(()=>parseOfficialSummary(header+line+footer,'2026-11-20',names,new Set(['ALPHA','MISSING'])),/Incomplete/);
 assert.throws(()=>parseOfficialSummary(header+line+footer,'2026-11-20',names,undefined),/universe/);
 assert.equal(parseOfficialSummary(header+line+emptyFunds+'\n'+fund+'\nEQUITIES TOTALS 910 6,611,332','2026-11-20',names,new Set(['ALPHA'])).length,1);
 const etp='\nPrice List (ETP)\nS/N SECTOR MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 TEST ETF 100.00 10.00 - 1 1';
 assert.equal(parseOfficialSummary(header+line+emptyFunds+'\n'+fund+'\nEQUITIES TOTALS 910 6,611,332'+etp,'2026-11-20',names,new Set(['ALPHA'])).length,1);
 assert.throws(()=>parseOfficialSummary(header+line+emptyFunds+'\n'+fund+'\nPrice List (ETP)','2026-11-20',names,new Set(['ALPHA'])),/totals/);
});
test('a prior trade date is evidence only in a fully validated current post-close report',()=>{
 const current=header.replace('Printed 20/11/2026','Printed 21/11/2026');
 const text=current+line+emptyFunds+'\nEQUITIES TOTALS 910 6,611,332';
 assert.equal(summaryReportDate(text,'2026-11-21'),'2026-11-20');
 assert.equal(parseOfficialSummary(text,'2026-11-20',names,new Set(['ALPHA']),'2026-11-21').length,1);
 assert.throws(()=>summaryReportDate(text.replace('Printed 21/11/2026','Printed 20/11/2026'),'2026-11-21'),/current post-close/);
 assert.throws(()=>summaryReportDate(text.replace('16:08:43','15:08:43'),'2026-11-21'),/current post-close/);
 assert.throws(()=>parseOfficialSummary(text.replace('EQUITIES TOTALS 910','EQUITIES TOTALS 911'),'2026-11-20',names,new Set(['ALPHA']),'2026-11-21'),/totals/);
 assert.throws(()=>parseOfficialSummary(text,'2026-11-20',new Map(),new Set(['ALPHA']),'2026-11-21'),/Unmapped/);
});
test('EOD schedule uses WAT and only verified trading days',async()=>{
  const {eodSlot}=await import('../lib/market/schedule.mjs');
  assert.deepEqual(eodSlot(new Date('2026-11-27T15:30:00Z'),true),{date:'2026-11-27',slot:'16:30'});
  assert.deepEqual(eodSlot(new Date('2026-11-27T16:00:00Z'),true),{date:'2026-11-27',slot:'17:00'});
  assert.deepEqual(eodSlot(new Date('2026-11-27T17:00:00Z'),true),{date:'2026-11-27',slot:'18:00'});
  assert.equal(eodSlot(new Date('2026-11-27T15:30:00Z'),false),null);
  assert.equal(eodSlot(new Date('2026-11-27T14:00:00Z'),true),null);
  assert.deepEqual(eodSlot(new Date('2026-11-27T15:34:59Z'),true),{date:'2026-11-27',slot:'16:30'});
  assert.deepEqual(eodSlot(new Date('2026-11-27T15:35:00Z'),true),{date:'2026-11-27',slot:'16:30'});
  assert.equal(eodSlot(new Date('2026-11-27T18:00:00Z'),true),null);
});
test('NGX downloader uses one identified request per scheduled attempt',async()=>{
 const {downloadNgxPdf}=await import('../lib/market/download.mjs'); const url=officialSummaryUrl('2026-11-20'); let calls=0;
 const fetcher=async (input,init)=>{calls++;assert.equal(input,url);assert.equal(init.redirect,'error');assert.match(init.headers['User-Agent'],/ngxwall/);return new Response('',{status:503});};
 const cache={get:async()=>null,put:async()=>{},admit:async()=>true};
 await assert.rejects(()=>downloadNgxPdf(url,fetcher,async()=>{},cache),/503/);assert.equal(calls,1);
 await assert.rejects(()=>downloadNgxPdf('https://evil.example/file.pdf',fetcher,async()=>{}),/Invalid NGX URL/);
 await assert.rejects(()=>downloadNgxPdf(url,async()=>new Response('not a PDF'),async()=>{},cache),/Invalid NGX PDF/);
});

test('shares listing demands matching date, complete pages and unique exact identities',()=>{
 const row=[{x:21,y:800,text:'List of Equities as of Date 20/11/2026'},{x:28,y:500,text:'ALPHA'},{x:92,y:501,text:'ALPHA'},{x:92,y:492,text:'PLC'},{x:400,y:500,text:'1,000'},{x:480,y:500,text:'1,000.00'},{x:20,y:30,text:'Page'},{x:40,y:30,text:'1'},{x:50,y:30,text:'of'},{x:60,y:30,text:'1'}];
 const parsed=parseOfficialShares([row],'2026-11-20');assert.equal(parsed.names.get('ALPHA PLC')[0].symbol,'ALPHA');assert.equal(parsed.symbols.size,1);
 assert.throws(()=>parseOfficialShares([row],'2026-11-19'),/date/);
 assert.throws(()=>parseOfficialShares([row.slice(0,-1)],'2026-11-20'),/pages/);
 assert.throws(()=>parseOfficialShares([[...row,{x:28,y:450,text:'ALPHA'},{x:92,y:451,text:'OTHER PLC'},{x:400,y:450,text:'1,000'},{x:480,y:450,text:'1,000.00'}]],'2026-11-20'),/Ambiguous/);
 assert.ok(officialSharesUrl('2026-11-20').includes('20-11-2026.pdf'));
});
