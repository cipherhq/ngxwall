import { execFileSync } from 'node:child_process';

// Vercel treats exit 0 as "skip". Unknown state always runs a build.
if (process.env.VERCEL_ENV !== 'preview') process.exit(1);
try {
  const base = process.env.VERCEL_GIT_PREVIOUS_SHA;
  if (!base || !/^[0-9a-f]{40}$/i.test(base)) process.exit(1);
  const output = execFileSync('git', ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', base, 'HEAD', '--']);
  if (!output.length || output[output.length - 1] !== 0) process.exit(1);
  const paths = output.subarray(0, -1).toString('utf8').split('\0');
  const docsOnly = paths.every(path => path && (path.startsWith('specs/') || path.startsWith('docs/') || path.startsWith('design/') || path.endsWith('.md')));
  console.log(docsOnly ? 'Skipping documentation-only preview build.' : 'Building preview: application changes detected.');
  process.exit(docsOnly ? 0 : 1);
} catch {
  console.log('Unable to verify diff; building preview.');
  process.exit(1);
}
