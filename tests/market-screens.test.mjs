import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSavedScreen} from '../lib/market/screen-filters.mjs';
test('saved screen accepts only bounded recognized filters',()=>{
  const f=new FormData(); f.set('name','Dividend');f.set('yield_min','4.5');f.set('sector','Banking');
  assert.deepEqual(parseSavedScreen(f),{name:'Dividend',filters:{yield_min:'4.5',sector:'Banking'}});
  f.set('user_id','attacker'); assert.throws(()=>parseSavedScreen(f));
  f.delete('user_id');f.set('yield_min','-3');assert.throws(()=>parseSavedScreen(f));
  f.set('yield_min','4');f.append('yield_min','5');assert.throws(()=>parseSavedScreen(f));
});
