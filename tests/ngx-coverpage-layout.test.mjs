import test from 'node:test';
import assert from 'node:assert/strict';
import {parseNgxCoverpage} from '../lib/market-strip/parsers.mjs';
// Synthetic values, modeled on the two-page layout of the owner-admitted
// 2026-11-27 document (SHA256 3b8d6c1feff1755ed10ff04c4eb206e73745a1f97ab3b0457c9f33dc64112b1c).
const date='2026-11-27';
const header='Mon Tue Wed Thu Fri\nSymbol Description 23/11/2026 24/11/2026 25/11/2026 26/11/2026 27/11/2026';
const source=`Daily Official List For 27/11/2026
Print Date 27/11/2026
BenchMark Rate (Central Bank of Nigeria)
Monetary Policy Rate: 20.00%
Market Capitalization and All Shares Index (Equities Only)
Market Capitalization (N) Index Value
Monday 23/11/2026 100,000,000,000,000.00 1,001.10
Tuesday 24/11/2026 101,000,000,000,000.00 1,002.20
Wednesday 25/11/2026 102,000,000,000,000.00 1,003.30
Thursday 26/11/2026 103,000,000,000,000.00 1,004.40
Friday 27/11/2026 104,000,000,000,000.00 1,005.50
Highest Index Point: 1,005.50
Lowest Index Point: 1,001.10
Average Index Point: 1,003.30
Indices
${header}
NGXMAINBOARD
NGX Main-Board Index 10.10 11.11 12.12 13.13 14.14
NGX30
NGX 30 Index 2,001.10 2,002.20 2,003.30 2,004.40 2,005.50
Page 1 of 2
${header}
NGXOTHER
Other Index 30.30 31.31 32.32 33.33 34.34
Page 2 of 2`;
test('official coverpage keeps ASI index-value distinct from market cap and joins unique split NGX30 code/description',()=>{const rows=parseNgxCoverpage(source,date);assert.deepEqual(rows.map(r=>[r.series,r.value,r.observedOn]),[['ngx_asi_price','1005.50',date],['ngx_30_price','2005.50',date]]);assert.equal(rows[0].sourceUrl,'https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%2027-11-2026.pdf');});
test('explicit date/weekday columns determine NGX30 selection even when requested date is not last',()=>{const reversed='Fri Thu Wed Tue Mon\nSymbol Description 27/11/2026 26/11/2026 25/11/2026 24/11/2026 23/11/2026';const text=source.replaceAll(header,reversed).replace('2,001.10 2,002.20 2,003.30 2,004.40 2,005.50','2,005.50 2,004.40 2,003.30 2,002.20 2,001.10');assert.equal(parseNgxCoverpage(text,date)[1].value,'2005.50');});
test('report and print dates are exact, unique, and cannot be exchanged with another session',()=>{for(const bad of[source.replace('Print Date 27/11/2026','Print Date 26/11/2026'),source+'\nPrint Date 27/11/2026',source.replace('List For 27/11/2026','List For 26/11/2026'),source+'\nDaily Official List For 27/11/2026',source.replace('Print Date 27/11/2026','')])assert.throws(()=>parseNgxCoverpage(bad,date));assert.throws(()=>parseNgxCoverpage(source,'2026-11-26'));});
test('equities section refuses cap/index confusion, incomplete rows, duplicate dates and wrong weekday',()=>{for(const bad of[source.replace('Market Capitalization (N) Index Value','Index Value Market Capitalization (N)'),source.replace('104,000,000,000,000.00 1,005.50','1,005.50 104,000,000,000,000.00'),source.replace('Friday 27/11/2026','Thursday 27/11/2026'),source.replace('Friday 27/11/2026 104,000,000,000,000.00 1,005.50','Friday 27/11/2026 104,000,000,000,000.00'),source.replace('Highest Index Point:','Friday 27/11/2026 104,000,000,000,000.00 1,005.50\nHighest Index Point:'),source.replace('(Equities Only)','(All Assets)')])assert.throws(()=>parseNgxCoverpage(bad,date));});
test('NGX30 requires exactly one explicit associated code and description with five safe numerical columns',()=>{for(const bad of[source.replace('NGX30\nNGX 30 Index','NGXETF30\nNGX 30 Index'),source.replace('NGX30\nNGX 30 Index','NGX30\nAnother Index'),source+'\nNGX30\nNGX 30 Index 1.00 2.00 3.00 4.00 5.00',source+'\nNGX 30 Index 1.00 2.00 3.00 4.00 5.00',source.replace('2,005.50','2,005.50 2,006.60'),source.replace('2,005.50','2,05.50'),source.replace('2,005.50','0.00'),source.replace('2,005.50','NA')])assert.throws(()=>parseNgxCoverpage(bad,date));});
test('all repeated headers must agree on unique real dates and weekday columns',()=>{for(const bad of[source.replaceAll('23/11/2026 24/11/2026','23/11/2026 23/11/2026'),source.replaceAll('23/11/2026 24/11/2026','23/11/2026 31/11/2026'),source.replaceAll('Mon Tue Wed Thu Fri','Mon Wed Tue Thu Fri'),source.replace('Page 1 of 2\n'+header,'Page 1 of 2\n'+header.replace('27/11/2026','20/11/2026')),source.replaceAll('27/11/2026\nNGX','28/11/2026\nNGX')])assert.throws(()=>parseNgxCoverpage(bad,date));});

test('official page evidence is complete and all pages retain one matching dated index header',()=>{for(const bad of[source.replace('Page 2 of 2',''),source.replace('Page 2 of 2','Page 3 of 3'),source.replace('Page 2 of 2','Page 1 of 2'),source.replace('Page 1 of 2\n'+header,'Page 1 of 2')])assert.throws(()=>parseNgxCoverpage(bad,date));});
