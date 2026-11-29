import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOfficialRecords } from '../lib/market/official-universe.mjs';
const text='Prices for Securities Traded as of 20/11/2026\nPrinted 20/11/2026 16:08:43.043\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 ALPHA PLC 10.00 5.00 - 0 0\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\nEQUITIES TOTALS 0 0';
const universe=(name='ALPHA PLC')=>({names:new Map([[name,[{symbol:'ALPHA',sector:null}]]]),symbols:new Set(['ALPHA'])});
test('known cached universe is reused without fetching shares',async()=>{
 let requests=0;
 const rows=await resolveOfficialRecords({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:universe(),fetchUniverse:async()=>{requests++;return universe()}});
 assert.equal(rows.length,1);assert.equal(requests,0);
});
test('unknown entry triggers exactly one refresh and no symbol guessing',async()=>{
 let requests=0;
 const rows=await resolveOfficialRecords({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:universe('OLD PLC'),fetchUniverse:async()=>{requests++;return universe()}});
 assert.equal(rows[0].symbol,'ALPHA');assert.equal(requests,1);
 await assert.rejects(()=>resolveOfficialRecords({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:universe('OLD PLC'),fetchUniverse:async()=>universe('OLD PLC')}),/Unmapped/);
});
test('missing cache permits one initial fetch and malformed report never triggers refresh',async()=>{
 let requests=0;
 await resolveOfficialRecords({text,date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:null,fetchUniverse:async()=>{requests++;return universe()}});
 assert.equal(requests,1);
 await assert.rejects(()=>resolveOfficialRecords({text:text.replace('EQUITIES TOTALS 0','EQUITIES TOTALS 1'),date:'2026-11-20',asOf:'2026-11-20',cachedUniverse:universe(),fetchUniverse:async()=>{requests++;return universe()}}),/totals/);
 assert.equal(requests,1);
});
