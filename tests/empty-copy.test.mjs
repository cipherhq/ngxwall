import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { emptyCopy } from '../components/empty-copy.mjs';

async function pageFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory() ? pageFiles(join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [join(dir, entry.name)] : []))).flat();
}
test('every source-specific empty state uses a grammatical connection phrase', async () => {
  const counts = { public: 0, protected: 0 };
  for (const file of await pageFiles('app')) {
    const content = await readFile(file, 'utf8');
    for (const match of content.matchAll(/<Empty\b[^>]*?source="([^"]+)"/g)) {
      if (file.startsWith('app/(public)/')) counts.public++;
      if (file.startsWith('app/(protected)/')) counts.protected++;
      assert.match(match[1], /\b(?:is|are)$/u, `${file}: ${match[1]}`);
      assert.doesNotMatch(emptyCopy('Example', match[1]), /\b(?:is|are) is connected/u);
    }
  }
  assert.ok(counts.public > 0, 'public pages must include checked empty states');
  assert.ok(counts.protected > 0, 'private pages must include checked empty states');
  assert.equal(emptyCopy('Live sector moves', 'NGX prices are'), 'Live sector moves. Data appears once NGX prices are connected.');
});
