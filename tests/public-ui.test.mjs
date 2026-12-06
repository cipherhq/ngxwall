import {unavailableHeatmap} from '../lib/market/heatmap.mjs';
import {buildStrip} from '../lib/market-strip/display.mjs';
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
function load(path, market={enabled:false,prices:[],latestImportFailed:false}, exportName='default', {heatmap=unavailableHeatmap(),marks=[]}={}) {
  const input=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
  const js=ts.transpileModule(input,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  const dependencies={'@/components/private-tracking':{GoalSummary:()=>null,WaitingPaper:()=>null},'@/components/wall-research':{WallIdeas:()=>null},'@/lib/portfolio/queries':{getGoalState:async()=>({goal:null})},'react/jsx-runtime':jsx,'@/components/market-strip':{MarketStrip:({cells})=>React.createElement('div',{className:'market-strip'},cells.map(c=>React.createElement('div',{key:c.id,className:'market-cell'},c.name+' '+c.value+' '+c.reason)))},'@/lib/race/queries':{getRaceState:async scope=>({scope,unavailable:false,reasons:[],asOf:null,interval:null,rows:[],sinceInception:[],definition:'No comparable observations.'})},'./market-ui':components,'./forecast-report':{watTime:v=>v},'@/app/(protected)/paper/actions':{startPaper:async()=>{},decidePaper:async()=>{},pausePaper:async()=>{},proposePaper:async()=>{}},'@/lib/reports/queries':{getForecastState:async()=>({latest:null,unavailable:false})},'@/components/forecast-report':{watTime:v=>v},'@/lib/paper/queries':{getPaperState:async scope=>({scope,owner:false,unavailable:false,reasons:[],account:null,positions:[],proposals:[],activity:[],executionReady:false})},'next/link':{__esModule:true,default:Link},'@/lib/signals/queries':{getSignals:async()=>({signals:[],unavailable:false}),getSignal:async()=>null},'@/components/signal-research':{TopIdeas:()=>null,SignalSummary:()=>null,SignalLevels:()=>null,RulesChecklist:()=>null},'@/components/stock-price-chart':{StockPriceChart:()=>null},'@/lib/news/queries':{getNews:async()=>({stories:[],hasMore:false,unavailable:false})},'@/components/news-cards':{NewsCards:()=>null},'@/components/market-ui':components,'@/lib/auth/session':{requireUser:async()=>({role:'member'})},'@/lib/alerts':{getWallOperationalAlert:async()=>({active:false,detail:null})},'@/components/market-heatmap':{MarketHeatmap:()=>null},'@/lib/market-strip/queries':{getMarketStrip:async()=>buildStrip([],[],[])},'@/lib/market/provider':{ownerQuotes:async()=>[],ownerEvents:async()=>[],ownerFacts:async()=>[]},'@/lib/market/provider-quotes.mjs':{newerQuotes:()=>[]},'@/lib/market/heatmap':{getWallHeatmap:async()=>heatmap},'@/lib/market/queries':{getPublicMarket:async()=>market,getPublicStock:async()=>null,getPublicStockHistory:async()=>[]}};
  const require=name=>{if(name==='@/lib/refresh/read-state')return {refreshReadFailed(value){marks.push(value);}};if(name==='@/lib/refresh/server')return {withRefreshReceipt:page=>page};if(name==='@/components/auto-refresh')return {RefreshForm:'form',RefreshToolbar:()=>null};if(name==='@/components/performance')return{RaceDashboard:load('components/performance.tsx',market,'RaceDashboard')};if(name==='@/components/paper-account')return{PaperAccountView:load('components/paper-account.tsx',market,'PaperAccountView')};if(!(name in dependencies))throw Error(`Unexpected dependency ${name}`);return dependencies[name];};
  const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{ URLSearchParams })(exports,require);return exports[exportName];
}

test('shared paper does not render personal account or goal data',async()=>{
  for(const [path,forbidden] of [['app/(protected)/paper/page.tsx',/Your goal|PORTFOLIO VALUE|₦10M|Yours · you approve|veto statistics|both accounts/]]){
    const Page=load(path);const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));assert.doesNotMatch(html,forbidden);
  }
  const Paper=load('app/(protected)/paper/page.tsx');const html=renderToStaticMarkup(await Paper({searchParams:Promise.resolve({})}));assert.match(html,/Simulation, dummy money/);
});
test('signed-in stock page retains required unavailable trade levels',async()=>{
  const Page=load('app/(protected)/stock/page.tsx');const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({})}));
  assert.match(html,/Trade levels appear once ngxwall’s analysis covers this stock\./);assert.doesNotMatch(html,/position size|your rules/i);
});

test('Screener applies public filters and respects disabled price output',async()=>{
  const row=(symbol,price,cap)=>({symbol,name:symbol,sector:'Banking',market:'NGX',currency:'NGN',price,marketCap:cap,changePct:2,volume:200,avgVolume20:100,momentum20Pct:4,pe:5,dividendYield:3,high52:price*1.05,low52:price*.5,score:75,sentiment:'positive',liquid:true,tradeDate:'2026-11-27',sourceLabel:'Source: NGX, end of day',stale:false,asOfLabel:'Close, Nov 27'});
  const Page=load('app/(protected)/screener/page.tsx',{enabled:true,prices:[row('ALPHA',10,100),row('BETA',40,400)],latestImportFailed:false});
  const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({price_max:'20',volume_min:'1.5',position:'high',within_pct:'10'})}));
  assert.match(html,/ALPHA/);assert.doesNotMatch(html,/BETA/);assert.match(html,/Source: NGX, end of day/);assert.match(html,/Close, Nov 27/);
  const Off=load('app/(protected)/screener/page.tsx',{enabled:false,prices:[],latestImportFailed:false});
  const empty=renderToStaticMarkup(await Off({searchParams:Promise.resolve({price_max:'20'})}));assert.doesNotMatch(empty,/ALPHA|BETA/);assert.match(empty,/Price unavailable/);
});


test('all market pages use the protected dynamic shell',()=>{
 const layout=readFileSync(new URL('../app/(protected)/layout.tsx',import.meta.url),'utf8');
 assert.match(layout,/AppShell/);assert.match(layout,/force-dynamic/);assert.match(layout,/force-no-store/);
});

test('score presets exclude missing metrics and signal outage is distinct from missing evidence',async()=>{
 const row=(symbol,score)=>({symbol,name:symbol,sector:null,price:10,marketCap:null,changePct:null,volume:null,avgVolume20:null,momentum20Pct:null,pe:null,dividendYield:null,high52:null,low52:null,score,sentiment:null,liquid:null,tradeDate:'2026-11-27',asOfLabel:'Close, Nov 27',stale:false});
 const Page=load('app/(protected)/screener/page.tsx',{enabled:true,prices:[row('COMPLETE',75),row('MISSING',null)],latestImportFailed:false});
 const html=renderToStaticMarkup(await Page({searchParams:Promise.resolve({preset:'score'})}));assert.match(html,/COMPLETE/);assert.doesNotMatch(html,/MISSING/);
 const Outage=load('app/(protected)/screener/page.tsx',{enabled:true,prices:[row('STORED',null)],latestImportFailed:false,signalsUnavailable:true});
 const unavailable=renderToStaticMarkup(await Outage({searchParams:Promise.resolve({})}));assert.match(unavailable,/Signal analysis is temporarily unavailable/);assert.match(unavailable,/STORED/);assert.match(unavailable,/Why some values are unavailable/);assert.match(unavailable,/20 prior trading sessions/);assert.match(unavailable,/complete year of verified high\/low history/);assert.match(unavailable,/dated, sourced company fundamentals/);assert.match(unavailable,/A dash means the required verified input is unavailable, never zero/);
 assert.match(unavailable,/fresh close, momentum, volume and liquidity inputs/);assert.match(unavailable,/fundamentals contribute to the score/);assert.match(unavailable,/news can add a bonus/);assert.match(unavailable,/adjacent verified trading closes/);assert.doesNotMatch(unavailable,/including history, fundamentals and corroborated news/);
});

test('Wall receipt marks only heatmap transport failure, preserving truthful unavailable evidence',async()=>{
 for(const backendError of [false,true]){
  const marks=[],heatmap={...unavailableHeatmap(),backendError};
  const Page=load('app/(protected)/page.tsx',{enabled:true,prices:[],latestImportFailed:false},'default',{heatmap,marks});
  await Page();assert.deepEqual(marks,[backendError]);
 }
});
