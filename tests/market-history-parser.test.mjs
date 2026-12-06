import test from 'node:test';
import assert from 'node:assert/strict';
import {historicalUniverse,parseHistoricalSummary} from '../lib/market/history-parser.mjs';
import {officialSharesUrl} from '../lib/market/official-parser.mjs';
const date='2026-11-20';
const evidence={reportDate:date,sourceUrl:officialSharesUrl(date),bodySha256:'a'.repeat(64),identities:[{symbol:'ALPHA',name:'OLD ALPHA PLC'}]};
const text='Prices for Securities Traded as of 20/11/2026\nPrinted 20/11/2026 16:08:43.043\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 OLD ALPHA PLC 100.00 38.25 - 1 20\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n2 TEST FUND 100.00 10.00 - 1 10\nEQUITIES TOTALS 2 30';
test('historical summary keeps dated issuer name and source observations, excluding mutual funds',()=>{
 const result=parseHistoricalSummary(text,date,evidence),row=result.records[0];
 assert.equal(result.records.length,1);assert.equal(result.mutualFundsSkipped,1);
 assert.equal(row.name,'OLD ALPHA PLC');assert.equal(row.symbol,'ALPHA');assert.equal(row.sector,null);
 assert.equal(row.marketCap,100_000_000);assert.equal(row.volume,20);assert.equal(row.changePct,null);
 assert.equal(row.open,null);assert.equal(row.high,null);assert.equal(row.low,null);
});
test('current or different-date mapping cannot establish historical issuer identity',()=>{
 for(const bad of [{...evidence,reportDate:'2026-11-27'},{...evidence,sourceUrl:officialSharesUrl('2026-11-27')},{...evidence,bodySha256:'bad'},{...evidence,identities:[]}]) assert.throws(()=>parseHistoricalSummary(text,date,bad),/evidence/);
 assert.throws(()=>parseHistoricalSummary(text,date,{...evidence,identities:[{symbol:'ALPHA',name:'NEW ALPHA PLC'}]}),/Unmapped/);
});
test('renamed, delisted, missing and reused-symbol ambiguity fails the whole session',()=>{
 assert.throws(()=>historicalUniverse(date,{...evidence,identities:[...evidence.identities,{symbol:'ALPHA',name:'REUSED ALPHA PLC'}]}),/Ambiguous/);
 assert.throws(()=>historicalUniverse(date,{...evidence,identities:[...evidence.identities,{symbol:'OTHER',name:'OLD ALPHA PLC'}]}),/Ambiguous/);
 assert.throws(()=>parseHistoricalSummary(text,date,{...evidence,identities:[...evidence.identities,{symbol:'DELISTED',name:'DELISTED PLC'}]}),/Incomplete/);
});
test('backfill rejects previous trade dates even within a printed-date-valid edition',()=>{
 assert.throws(()=>parseHistoricalSummary(text.replaceAll('as of 20/11/2026','as of 19/11/2026'),date,evidence),/date/);
 assert.throws(()=>parseHistoricalSummary(text.replace('Printed 20/11/2026','Printed 21/11/2026'),date,evidence),/post-close/);
 assert.throws(()=>parseHistoricalSummary(text.replace('EQUITIES TOTALS 2 30','EQUITIES TOTALS 2 31'),date,evidence),/totals/);
});
test('historical parsing resolves a unique 30-character name only from same-date shares',()=>{
 const short='DANGOTE PETROLEUM REFINERY AND';
 const full='DANGOTE PETROLEUM REFINERY AND PETROCHEMICALS FZE';
 assert.equal(short.length,30);
 const summary=text.replace('OLD ALPHA PLC',short);
 const source={...evidence,identities:[{symbol:'DANGREF',name:full}]};
 assert.equal(parseHistoricalSummary(summary,date,source).records[0].name,full);
 assert.throws(()=>parseHistoricalSummary(summary,date,{...source,reportDate:'2026-11-19'}),/evidence/);
 assert.throws(()=>parseHistoricalSummary(summary,date,{...source,identities:[...source.identities,{symbol:'OTHER',name:short+' OTHER PLC'}]}),/Ambiguous/);
});
