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
test('private saved screens preserve bounded company searches and reject duplicate or control input',()=>{
 const form=new FormData();form.set('name','My bank search');form.set('q','  Zenith Bank  ');form.set('price_min','20');
 assert.deepEqual(parseSavedScreen(form),{name:'My bank search',filters:{q:'Zenith Bank',price_min:'20'}});
 form.append('q','another search');assert.throws(()=>parseSavedScreen(form));
 form.delete('q');form.set('q','x'.repeat(101));assert.throws(()=>parseSavedScreen(form));
 form.set('q','Zenith\u0000Bank');assert.throws(()=>parseSavedScreen(form));
});
test('saved research horizon is bounded and retained',()=>{
 const f=new FormData();f.set('name','Income');f.set('horizon','invest');
 assert.equal(parseSavedScreen(f).filters.horizon,'invest');
 f.set('horizon','unknown');assert.throws(()=>parseSavedScreen(f));
});
