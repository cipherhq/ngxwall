import test from 'node:test';
import assert from 'node:assert/strict';
import {readQuotes,newerQuotes} from '../lib/market/provider-quotes.mjs';
const row = {symbol:'ABC',price:12,volume:null,last_updated:'2025-01-02T23:05:00Z'};
const feed = (page,symbol) => ({data:[{...row,symbol}],pagination:{page,total:2,total_pages:2}});
test('quote updates use Lagos dates, exclude unknown stocks and never mutate closing prices',async()=>{
  const prices=[{symbol:'ABC',tradeDate:'2025-01-02',price:10}];
  const quotes=await readQuotes(page=>feed(page,page===1?'ABC':'XYZ'));
  assert.deepEqual(newerQuotes(quotes,prices),[{symbol:'ABC',price:12,date:'2025-01-03'}]);
  assert.equal(prices[0].price,10);
  assert.deepEqual(newerQuotes(quotes,[{symbol:'ABC',tradeDate:'2025-01-03'}]),[]);
});
test('partial and overlapping responses do not leak into the Wall',async()=>{
  await assert.rejects(readQuotes(page=>feed(page,'ABC')),/symbol/);
  await assert.rejects(readQuotes(()=>feed(1,'ABC')),/pagination/);
});
