import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('robots permits public pages while excluding private and API routes',()=>{
  const source=readFileSync(new URL('../app/robots.ts',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports={};runInNewContext(`(function(exports){${js}\n})`,{})(exports);
  const config=exports.default(); assert.equal(config.rules.allow,'/');
  for(const path of ['/api','/portfolio','/paper/mine','/goal','/screens','/market-import','/market-setup','/rules','/users','/auth','/login']) assert.ok(config.rules.disallow.includes(path),path);
});
