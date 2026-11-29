import test from 'node:test';
import assert from 'node:assert/strict';
import { personalNavigation } from '../components/navigation.mjs';

test('personal navigation exposes portfolio and rules to members, and users only to the owner', () => {
  assert.deepEqual(personalNavigation('member').map(item => item.href), ['/portfolio', '/goal', '/paper/mine', '/screens', '/rules']);
  assert.deepEqual(personalNavigation('owner').map(item => item.href), ['/portfolio', '/goal', '/paper/mine', '/screens', '/rules', '/market-import', '/alerts', '/users']);
});
