import test from 'node:test';
import assert from 'node:assert/strict';
import {selectFacts} from '../lib/market/investo-facts.mjs';
const now=new Date('2026-12-06T12:00:00Z');
const row={period_label:'Q1-2026',fiscal_year:2026,source:'proshare',eps:-2,pe_ratio:-12,book_value_per_share:0,fetched_at:'2026-07-16T21:25:03.354+00:00'};
test('historical source distinguishes actual losses and zero from missing ratios',()=>{
 assert.deepEqual(selectFacts([row],now),{period:'Q1-2026',year:2026,source:'Proshare',kind:'Retrieved',date:'2026-07-16',eps:-2,pe:null,book:0});
});
test('no future filing, ambiguous unit strings, or unsupported provenance',()=>{
 assert.equal(selectFacts([{...row,filing_date:'2026-12-07'},{...row,eps:'12m',book_value_per_share:null},{...row,source:'other'}],now),null);
});
