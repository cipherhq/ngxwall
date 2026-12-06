import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluate} from '../scripts/evaluate-closes.mjs';

const day = '2026-12-04';
const quote = {symbol:'TEST',price:5,volume:0,last_updated:day+'T20:00:00Z'};
const mock = body => ({ok:true,json:async()=>body});
const ngn = async (second='SECOND') => evaluate('ngn',day,{NGN_MARKET_API_KEY:'fixture'},async url=>{
  const page = Number(new URL(url).searchParams.get('page'));
  return mock({data:{data:[page===1?quote:{...quote,symbol:second,trade_date:day}],
    pagination:{page,total:2,total_pages:2}}});
});
test('a same-day update does not establish a trading date',async()=>{
  assert.deepEqual(await ngn(),{provider:'ngn',date:day,total:2,matching:1,undated:1,invalid:0,otherDates:0});
  await assert.rejects(ngn('test'),/duplicate/);
});
test('prior closes and unusable quotes cannot count as current',async()=>{
  const rows = [quote,{...quote,symbol:'B',trade_date:day+'T00:00:00'},
    {...quote,symbol:'C',trade_date:'2026-12-02'}, {...quote,symbol:'D',price:null}];
  const run = count => evaluate('investo',day,{INVESTO_API_KEY:'fixture'},async()=>mock({data:rows,meta:{count}}));
  assert.deepEqual(await run(4),{provider:'investo',date:day,total:4,matching:1,undated:1,invalid:1,otherDates:1});
  await assert.rejects(run(5),/Partial/);
});
test('stop immediately on a quota failure',async()=>{
  let calls=0;
  await assert.rejects(evaluate('ngn',day,{NGN_MARKET_API_KEY:'fixture'},async()=>{
    calls++;
    return {ok:false,status:429};
  }),/429/);
  assert.equal(calls,1);
});
