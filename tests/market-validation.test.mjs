import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMarketCsv,isStale,watDate} from '../lib/market/validation.mjs';
const head = 'symbol,name,sector,market,currency,trade_date,close,open,high,low,volume,change_pct,market_cap\n';
const row = 'ABC,"Alpha, Plc",Banking,NGX,NGN,2026-11-27,12.5,12,13,11,100,2.5,100000';
test('strict CSV parses quoted names, preserves unavailable fields and rejects malformed data',()=>{
  const result = parseMarketCsv(head+row); assert.equal(result.length,1); assert.equal(result[0].name,'Alpha, Plc'); assert.equal(result[0].close,12.5);
  assert.throws(()=>parseMarketCsv(head+row+'\n'+row),/Duplicate/);
  for (const bad of [row.replace('2026-11-27','2026-02-30'),row.replace(',NGX,',',NYSE,'),row.replace(',12.5,',',0,'),row.replace(',100,2.5,',',-1,2.5,'),row.replace(',13,11,',',10,11,')]) assert.throws(()=>parseMarketCsv(head+bad));
  assert.throws(()=>parseMarketCsv(head+'"unterminated'),/Malformed/);
});
test('freshness uses the latest due session and fails closed on uncertain dates',()=>{
 const calendar=[['2026-12-03',true],['2026-12-04',true],['2026-12-05',false],['2026-12-06',false],['2026-12-07',true],['2026-12-08',false]].map(([calendar_date,is_trading_day])=>({calendar_date,is_trading_day}));
 const stale=(trade,at,days=calendar)=>isStale(trade,watDate(new Date(at)),days,new Date(at));
 assert.equal(stale('2026-12-03','2026-12-04T14:59:59Z'),false);
 assert.equal(stale('2026-12-03','2026-12-04T15:00:00Z'),true);
 assert.equal(stale('2026-12-04','2026-12-04T14:59:59Z'),true);
 assert.equal(stale('2026-12-04','2026-12-04T15:00:00Z'),false);
 assert.equal(stale('2026-12-03','2026-12-06T12:00:00Z'),true);
 assert.equal(stale('2026-12-04','2026-12-06T12:00:00Z'),false);
 assert.equal(stale('2026-12-04','2026-12-07T14:59:59Z'),false);
 assert.equal(stale('2026-12-04','2026-12-07T15:00:00Z'),true);
 assert.equal(stale('2026-12-07','2026-12-08T16:00:00Z'),false);
 assert.equal(stale('2026-12-05','2026-12-06T12:00:00Z'),true);
 assert.equal(stale('2026-12-07','2026-12-06T12:00:00Z'),true);
 assert.equal(stale('2026-12-04','2026-12-06T12:00:00Z',calendar.filter(d=>d.calendar_date!=='2026-12-05')),true);
 assert.equal(stale('2026-12-04','2026-12-06T12:00:00Z',[...calendar,calendar[1]]),true);
 assert.equal(isStale('2026-12-04','2026-12-06',calendar,new Date('2026-12-06T23:00:00Z')),true);
 assert.equal(isStale('2026-12-04','2026-12-06',calendar,new Date(NaN)),true);
 assert.equal(isStale('2026-12-04','2026-12-06',calendar),true);
});
test('20-day volume average requires the exact prior trading sessions',async()=>{
  const {averagePriorVolume20} = await import('../lib/market/validation.mjs');
  const calendar=[], rows=[]; const current = new Date('2026-11-28T00:00:00Z');
  for(let i=1;i<=25;i++) { const d=new Date(current); d.setUTCDate(d.getUTCDate()-i); const date=d.toISOString().slice(0,10); calendar.push({calendar_date:date,is_trading_day:true}); rows.push({trade_date:date,volume:100+i}); }
  assert.equal(averagePriorVolume20('2026-11-28',calendar,rows),110.5);
  assert.equal(averagePriorVolume20('2026-11-28',calendar,rows.slice(1)),null);
  assert.equal(averagePriorVolume20('2026-11-28',calendar.slice(1),rows),null);
});
test('20-day momentum uses actual prior close and fails closed on missing calendar',async()=>{
  const {momentumPrior20} = await import('../lib/market/validation.mjs');
  const calendar=[], rows=[]; const current=new Date('2026-11-28T00:00:00Z');
  for(let i=1;i<=22;i++) {const d=new Date(current);d.setUTCDate(d.getUTCDate()-i);const date=d.toISOString().slice(0,10);calendar.push({calendar_date:date,is_trading_day:true});rows.push({trade_date:date,close:100});}
  assert.ok(Math.abs(momentumPrior20('2026-11-28',120,calendar,rows)-20)<1e-8);
  assert.equal(momentumPrior20('2026-11-28',120,calendar.slice(1),rows),null);
  assert.equal(momentumPrior20('2026-11-28',120,calendar,rows.slice(0,19)),null);
});

test('same-day EOD imports are rejected before NGX close',async()=>{
 const {isEodDateReady}=await import('../lib/market/validation.mjs');
 assert.equal(isEodDateReady('2026-11-27',new Date('2026-11-27T14:59:59Z')),false);
 assert.equal(isEodDateReady('2026-11-27',new Date('2026-11-27T15:00:00Z')),true);
 assert.equal(isEodDateReady('2026-11-28',new Date('2026-11-27T17:00:00Z')),false);
});
