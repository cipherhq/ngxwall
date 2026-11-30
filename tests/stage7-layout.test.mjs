import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';
import * as nav from '../components/navigation.mjs';
function load(path,deps){const source=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${source}\n})`,{console})(exports,name=>{if(!(name in deps))throw Error(`Unexpected dependency ${name}`);return deps[name];});return exports;}
const Link=({href,children,...props})=>React.createElement('a',{href,...props},children);
function navigation(path){return load('components/navigation-links.tsx',{'react/jsx-runtime':jsx,'@/components/auto-refresh':{RefreshForm:({children,...props})=>React.createElement('form',props,children)},'react':React,'next/link':{__esModule:true,default:Link},'next/navigation':{usePathname:()=>path},'./navigation.mjs':nav});}
function shell(path,user){return load('components/app-shell.tsx',{'react/jsx-runtime':jsx,'@/components/auto-refresh':{RefreshForm:({children,...props})=>React.createElement('form',props,children),AutoRefreshProvider:({children})=>children,RefreshToolbar:()=>null},'next/link':{__esModule:true,default:Link},'@/lib/auth/session':{requireUser:async()=>{if(!user)throw Error('Sign in required');return user;}},'./navigation.mjs':nav,'./navigation-links':navigation(path)}).default;}
test('protected shell preserves owner/member authorization and accessible route selection',async()=>{
 for(const role of ['owner','member']){
  const html=renderToStaticMarkup(await shell('/paper/mine',{role,email:'a-very-long-private-email-with-<unsafe>-characters@example.com'})({children:React.createElement('h1',null,'Private content')}));
  assert.match(html,/href="#main-content"[^>]*>Skip to main content/);
  assert.match(html,/<main[^>]*id="main-content"[^>]*tabindex="-1"/i);
  assert.match(html,/href="\/about"[^>]*>About and disclaimer/);
  assert.match(html,/AI powered news aggregator\. Not financial advice\./);
  assert.doesNotMatch(html,/<unsafe>/);assert.match(html,/&lt;unsafe&gt;/);
  assert.equal((html.match(/href="\/paper\/mine" aria-current="page"/g)||[]).length,2);
  assert.match(html,/href="\/paper" aria-current="page"/); // bottom navigation's parent
  for(const href of ['/users','/alerts','/market-import'])assert.equal(html.includes(`href="${href}"`),role==='owner');
 }
 await assert.rejects(shell('/',null)({children:'private secret'}),/Sign in required/);
});
test('rendered navigation announces exactly the relevant link and keeps keyboard-native links',()=>{
 const {NavigationLinks}=navigation('/news/setup');
 const html=renderToStaticMarkup(React.createElement(NavigationLinks,{items:[{label:'Wall',href:'/'},{label:'News',href:'/news'},{label:'Paper',href:'/paper'}]}));
 assert.equal((html.match(/aria-current="page"/g)||[]).length,1);assert.match(html,/href="\/news" aria-current="page"/);assert.doesNotMatch(html,/role="button"|tabindex="-1"/);
});
test('mobile account uses a native labelled disclosure and a standard sign-out form',()=>{
 const {MobileAccount}=navigation('/portfolio');
 const html=renderToStaticMarkup(React.createElement(MobileAccount,{initial:'B',items:nav.personalNavigation('member')}));
 assert.match(html,/<details[^>]*class="mobile-account"/);assert.match(html,/<summary[^>]*aria-label="Open account menu"/);
 assert.match(html,/<form action="\/auth\/signout"[^>]*method="post"/);assert.match(html,/href="\/portfolio" aria-current="page"/);assert.doesNotMatch(html,/href="\/users"/);
});
