import test from 'node:test';
import assert from 'node:assert/strict';
import {selectFacts} from '../lib/market/investo-facts.mjs';
const now=new Date('2026-12-06T12:00:00Z');
const row={period_label:'Q1-2026',fiscal_year:2026,source:'proshare',eps:-2,pe_ratio:-12,book_value_per_share:0,fetched_at:'2026-07-16T21:25:03.354+00:00'};
test('historical source distinguishes actual losses and zero from missing ratios',()=>{
 assert.deepEqual(selectFacts([row],now),{period:'Q1-2026',year:2026,source:'Proshare',kind:'Retrieved',date:'2026-07-16',eps:-2,pe:null,book:0,growth:undefined});
});
test('no future filing, ambiguous unit strings, or unsupported provenance',()=>{
 assert.equal(selectFacts([{...row,filing_date:'2026-12-07'},{...row,eps:'12m',book_value_per_share:null},{...row,source:'other'}],now),null);
});
test('EPS growth requires matching period, provenance and positive prior earnings',()=>{
 const prior={...row,period_label:'Q1-2025',fiscal_year:2025,eps:4};
 assert.equal(selectFacts([{...row,eps:5},prior],now).growth,25);
 for(const patch of [{eps:0},{eps:-1},{period_label:'Q3-2025'},{source:'ngx_filing'}])
   assert.equal(selectFacts([row,{...prior,...patch}],now).growth,undefined);
});
import {vendorRatios} from '../lib/market/investo-facts.mjs';
test('vendor metrics must match ticker, provenance and freshness and keep percent units',()=>{
 const vendor_metrics={source:'ngx_pulse',source_type:'vendor_computed',roe:25.01,dividend_yield:0,pe_ratio:5.61,vendor_updated_at:'2026-12-05T00:00:00Z'};
 const read=(patch={},symbol='GTCO')=>vendorRatios({meta:{symbol},vendor_metrics:{...vendor_metrics,...patch}},'GTCO',now);
 assert.deepEqual(read(),{roe:25.01,yieldPct:0,pe:5.61,date:'2026-12-05'});
 assert.equal(read({},'OANDO'),null);
 for(const patch of [{source:'other'},{vendor_updated_at:'2026-12-07T00:00:00Z'},{vendor_updated_at:'2025-12-06T00:00:00Z'}])assert.equal(read(patch),null);
});
