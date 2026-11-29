import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsx from 'react/jsx-runtime';
import ts from 'typescript';

const Link = ({href, children, ...props}) => React.createElement('a',{href,...props},children);
const components = {
  Card: ({title, children}) => React.createElement('section',null,React.createElement('h2',null,title),children),
  Empty: ({what,source}) => React.createElement('p',null,`${what}. Data appears once ${source} connected.`),
  PageHeading: ({title,description}) => React.createElement('header',null,React.createElement('h1',null,title),React.createElement('p',null,description)),
  SectionLink: ({href,children}) => React.createElement('a',{href},children),
  PlaceholderFilters: ({labels}) => React.createElement('div',null,labels.join(', ')),
};
function load(path, market={enabled:false,prices:[],latestImportFailed:false}) {
  const input=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
  const js=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const dependencies={'react/jsx-runtime':jsx,'next/link':{__esModule:true,default:Link},'@/components/market-ui':components,'@/lib/market/queries':{getPublicMarket:async()=>market,getPublicStock:async()=>null,getPublicStockHistory:async()=>[]}};
  const require=name=>{if(!(name in dependencies))throw Error(`Unexpected dependency ${name}`);return dependencies[name];};
  const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{ URLSearchParams })(exports,require);return exports.default;
}

test('public shell contains no authenticated identity and links private areas to protected paths',()=>{
  const Shell=load('components/public-shell.tsx');const html=renderToStaticMarkup(React.createElement(Shell,null,'Public content'));
  assert.match(html,/AI powered news aggregator\. Not financial advice\./);
  for(const path of ['/','/news','/screener','/forecast','/paper','/about','/goal','/portfolio','/paper\/mine','/rules'])assert.match(html,new RegExp(`href="${path}"`));
  assert.doesNotMatch(html,/person@example|account-email|signout/);
});
test('public Wall and paper do not render personal account or goal data',async()=>{
  for(const [path,forbidden] of [['app/(public)/page.tsx',/Your goal|PORTFOLIO VALUE|₦10M/],['app/(public)/paper/page.tsx',/Yours · you approve|veto statistics|both accounts/]]){
    const Page=load(path);const html=renderToStaticMarkup(await Page({}));assert.doesNotMatch(html,forbidden);
  }
  const Paper=load('app/(public)/paper/page.tsx');const html=renderToStaticMarkup(await Paper({}));assert.match(html,/Simulation, dummy money/);
});
test('public stock page retains required unavailable trade levels',async()=>{
  const Page=load('app/(public)/stock/page.tsx');const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));
  assert.match(html,/Trade levels appear once ngxwall’s analysis covers this stock\./);assert.doesNotMatch(html,/position size|your rules/i);
});

test('Screener applies public filters and respects disabled price output',async()=>{
  const row=(symbol,price,cap)=>({symbol,name:symbol,sector:'Banking',market:'NGX',currency:'NGN',price,marketCap:cap,changePct:2,volume:200,avgVolume20:100,momentum20Pct:4,pe:5,dividendYield:3,high52:price*1.05,low52:price*.5,score:75,sentiment:'positive',liquid:true,tradeDate:'2026-11-27',sourceLabel:'Source: NGX, end of day',stale:false,asOfLabel:'Close, Nov 27'});
  const Page=load('app/(public)/screener/page.tsx',{enabled:true,prices:[row('ALPHA',10,100),row('BETA',40,400)],latestImportFailed:false});
  const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({price_max:'20',volume_min:'1.5',position:'high',within_pct:'10'})}));
  assert.match(html,/ALPHA/);assert.doesNotMatch(html,/BETA/);assert.match(html,/Source: NGX, end of day/);assert.match(html,/Close, Nov 27/);
  const Off=load('app/(public)/screener/page.tsx',{enabled:false,prices:[],latestImportFailed:false});
  const empty=renderToStaticMarkup(await Off({searchParams:Promise.resolve({price_max:'20'})}));assert.doesNotMatch(empty,/ALPHA|BETA/);assert.match(empty,/Price unavailable/);
});


test('public layout prevents full-route caching around the price kill switch',()=>{
  const source=readFileSync(new URL('../app/(public)/layout.tsx',import.meta.url),'utf8');
  const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const require=name=>{if(name==='react/jsx-runtime')return jsx;if(name==='@/components/public-shell')return {__esModule:true,default:({children})=>children};throw new Error(`Unexpected dependency ${name}`);};
  const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{})(exports,require);
  assert.equal(exports.dynamic,'force-dynamic');assert.equal(exports.fetchCache,'force-no-store');
});
