// Render the real shell and error components with only the server auth boundary
// replaced; no authentication bypass is shipped in the application.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import { personalNavigation, navigationCurrent } from '../components/navigation.mjs';

const notice = 'AI powered news aggregator. Not financial advice.';
const Link = ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children);
function load(path, user, exportName = 'default') {
  const input = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const js = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const dependencies = {
    'react/jsx-runtime': jsx,
    '@/components/auto-refresh': { RefreshForm: ({children,...props}) => React.createElement('form',props,children), AutoRefreshProvider: ({children}) => children, RefreshToolbar: () => null },
    'react': React,
    'next/navigation': { usePathname: () => '/portfolio' },
    'next/link': { __esModule: true, default: Link },
    '@/lib/auth/session': { requireUser: async () => { if (!user) throw new Error('redirect:/login'); return user; } },
    './navigation.mjs': { personalNavigation, navigationCurrent },
    './navigation-links': path === 'components/app-shell.tsx' ? { NavigationLinks: load('components/navigation-links.tsx', user, 'NavigationLinks'), MobileAccount: load('components/navigation-links.tsx', user, 'MobileAccount') } : {},
  };
  const require = name => { if (!(name in dependencies)) throw new Error(`Unexpected dependency ${name}`); return dependencies[name]; };
  const exports = {};
  runInNewContext(`(function(exports, require) { ${js}\n})`, {})(exports, require);
  return exports[exportName];
}
async function shell(role) {
  const user = role ? { role, email: 'person@example.test' } : null;
  const Shell = load('components/app-shell.tsx', user);
  return renderToStaticMarkup(await Shell({ children: React.createElement('h1', null, 'Private page') }));
}

test('rendered mobile owner menu has personal links, sign-out and disclaimer', async () => {
  const html = await shell('owner');
  const menu = html.match(/<details class="mobile-account">([\s\S]*?)<\/details>/)?.[1];
  assert.ok(menu);
  assert.match(menu, /aria-label="Open account menu"/);
  for (const path of ['/portfolio', '/goal', '/paper/mine', '/screens', '/rules', '/market-import', '/users']) assert.ok(menu.includes(`href="${path}"`));
  assert.match(menu, /<form action="\/auth\/signout" method="post"/);
  assert.ok(html.includes(notice));
  if (process.env.UI_TEST_HTML) {
    const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8').replace(/@import[^;]+;/g, '');
    writeFileSync(process.env.UI_TEST_HTML, `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style></head><body>${html}</body></html>`);
  }
});

test('member navigation excludes Users and unauthenticated access redirects', async () => {
  const html = await shell('member');
  assert.doesNotMatch(html, /href="\/users"/);
  assert.match(html, /href="\/rules"/);
  await assert.rejects(shell(null), /redirect:\/login/);
});

test('rendered error and not-found states show the exact disclaimer', () => {
  for (const path of ['app/error.tsx', 'app/global-error.tsx', 'app/not-found.tsx']) {
    const Component = load(path);
    const html = renderToStaticMarkup(React.createElement(Component, { error: new Error('test'), reset() {} }));
    assert.ok(html.includes(notice), path);
  }
});
