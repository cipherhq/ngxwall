import test from 'node:test';
import assert from 'node:assert/strict';
import { personalNavigation } from '../components/navigation.mjs';

test('personal navigation exposes portfolio and rules to members, and users only to the owner', () => {
  assert.deepEqual(personalNavigation('member').map(item => item.href), ['/portfolio', '/goal', '/paper/mine', '/screens', '/rules']);
  assert.deepEqual(personalNavigation('owner').map(item => item.href), ['/portfolio', '/goal', '/paper/mine', '/screens', '/rules', '/market-import', '/alerts', '/users']);
});

import {navigationCurrent} from '../components/navigation.mjs';
test('selected routes follow research and setup parents without root or prefix collisions',()=>{
 const primary=['/','/news','/screener','/forecast','/paper'];
 for(const [path,expected]of [['/','/'],['/stock','/screener'],['/why','/screener'],['/screener/','/screener'],['/news/setup','/news'],['/forecast','/forecast'],['/paper/setup','/paper'],['/paper/benchmarks','/paper'],['/paper/mine',null],['/newspaper',null],['/paperwork',null]]){
  assert.deepEqual(primary.filter(href=>navigationCurrent(href,path)),expected?[expected]:[],path);
 }
 assert.equal(navigationCurrent('/paper','/paper/mine','bottom'),true);
 assert.equal(navigationCurrent('/paper/mine','/paper/mine','personal'),true);
 assert.equal(navigationCurrent('/market-import','/market-setup/holidays','personal'),true);
 assert.equal(navigationCurrent('/','/portfolio','personal'),false);
 assert.equal(navigationCurrent('/paper',null),false);
});
