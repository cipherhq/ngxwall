import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileLegacyPrices} from '../lib/market/history-reconcile.mjs';
import {officialSummaryUrl} from '../lib/market/official-parser.mjs';
const date='2026-11-27';
const records=[{symbol:'ALPHA',market:'NGX',currency:'NGN',tradeDate:date,close:38.5,open:null,high:null,low:null,volume:200,changePct:null,marketCap:100_000_000},{symbol:'BETA',market:'NGX',currency:'NGN',tradeDate:date,close:40,open:null,high:null,low:null,volume:0,changePct:-1.25,marketCap:200_000_000}];
const rows=()=>records.map(x=>({market:x.market,symbol:x.symbol,currency:x.currency,trade_date:x.tradeDate,close:String(x.close),open:x.open,high:x.high,low:x.low,volume:String(x.volume),change_pct:x.changePct,market_cap:String(x.marketCap),source_url:officialSummaryUrl(date)}));
test('legacy equality checks complete source fields and accepts exact decimal DB representations',()=>{
 const raw=rows();raw[0].close='038.5000';raw[1].change_pct='-1.2500';assert.equal(reconcileLegacyPrices(date,records,raw.reverse()),true);
});
test('row count alone, duplicates, partial or extra universe never proves completion',()=>{
 const raw=rows();
 for(const bad of [[],raw.slice(0,1),[raw[0],raw[0]],raw.map((x,i)=>i?{...x,symbol:'UNKNOWN'}:x),[...raw,{...raw[0],symbol:'EXTRA'}]])assert.equal(reconcileLegacyPrices(date,records,bad),false);
 assert.equal(reconcileLegacyPrices(date,[records[0],records[0]],raw),false);
});
test('every raw date, currency, source and observation must equal parsed official data',()=>{
 const fields={market:'OTHER',currency:'USD',trade_date:'2026-11-26',source_url:officialSummaryUrl('2026-11-26'),close:'38.51',open:'38.50',high:'38.50',low:'38.50',volume:'201',change_pct:0,market_cap:'100000001'};
 for(const [field,value]of Object.entries(fields)){const raw=rows();raw[0][field]=value;assert.equal(reconcileLegacyPrices(date,records,raw),false,field);}
});
test('unknown and invalid numeric evidence cannot stand in for a null or zero',()=>{
 for(const [field,value]of [['change_pct',undefined],['volume',null],['close','NaN'],['market_cap',Infinity],['close','3.85e1'],['open',0]]){const raw=rows();raw[0][field]=value;assert.equal(reconcileLegacyPrices(date,records,raw),false,field);}
});
