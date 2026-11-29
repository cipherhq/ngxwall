import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('holiday actions and screen are owner-only and update through the server', async () => {
 const action = await readFile('app/(protected)/market-setup/holidays/actions.ts','utf8');
 const page = await readFile('app/(protected)/market-setup/holidays/page.tsx','utf8');
 assert.match(action,/await requireOwner\(\)/);
 assert.match(action,/market_set_holiday/);
 assert.match(page,/await requireOwner\(\)/);
 assert.match(page,/owner_override/);
 assert.doesNotMatch(action,/NEXT_PUBLIC_|service_role/i);
});
