import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import {renderToStaticMarkup as render} from 'react-dom/server';
const Link=({href,children,...props})=>React.createElement('a',{href,...props},children);
function load(path,extra={}){const code=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;const exports={};runInNewContext(`(function(exports,require){${code}\n})`,{})(exports,name=>{ if(name==='@/lib/refresh/read-state')return {refreshReadFailed(){}};if(name==='@/lib/refresh/server')return {withRefreshReceipt:page=>page};if(name==='@/components/auto-refresh')return {RefreshForm:'form',RefreshToolbar:()=>null};return ({'react/jsx-runtime':jsx,'next/link':{default:Link,__esModule:true},...extra}[name]??(()=>{throw Error(name)})());});return exports;}
const ui=load('components/signal-research.tsx'),chart=load('components/stock-price-chart.tsx');
const evidence=(overrides={})=>({articleId:'a',clusterId:'c',headline:'Verified headline',publisher:'Publisher',url:'https://example.test/story',publishedAt:'2026-11-27T10:00:00Z',taggedAt:'2026-11-27T11:00:00Z',direction:'up',eligible:true,reason:'Two qualified publisher groups',...overrides});
const signal=(overrides={})=>({symbol:'ALPHA',name:'Alpha',score:75,coverage:100,policyVersion:'v1',asOf:'2026-11-29T12:00:00Z',tradeDate:'2026-11-27',components:[{name:'News',max:40,value:30,reason:'Corroborated'},{name:'Momentum',max:25,value:0,reason:'Real zero'}],evidence:[],checklist:[{label:'Score threshold',status:'pass',detail:'75 >= 70'}],levels:{entry:10,stop:9,target1:11.5,target2:13,rulesRevision:2},reasons:[],...overrides});
test('missing components remain unavailable while real zero remains visible',()=>{const html=render(React.createElement(ui.ScoreBreakdown,{signal:signal({score:null,coverage:25,components:[{name:'News',max:40,value:null,reason:'Two sources needed'},{name:'Momentum',max:25,value:0,reason:'Real zero'}]})}));assert.match(html,/Insufficient data/);assert.match(html,/25% input coverage/);assert.match(html,/Unavailable/);assert.match(html,/0\.00/);assert.doesNotMatch(html,/NaN|undefined|\/100/);});
test('v3 score explanation describes normalized available components',()=>{const html=render(React.createElement(ui.SignalSummary,{signal:signal({score:null,policyVersion:'signals-v3-test'})}));assert.match(html,/required momentum, volume and liquidity/);assert.match(html,/Available components are normalized/);assert.doesNotMatch(html,/never.*redistributed/);});
test('Why page describes v3 weights and keeps legacy policy text generic',async()=>{
 let policyVersion='signals-v3-test';
 const Page=load('app/(protected)/why/page.tsx',{
  '@/components/performance':{SuggestionScorecard:()=>null},'@/lib/outcomes/queries':{getOutcomeScorecard:async()=>({unavailable:false})},
  '@/components/market-ui':{Card:({children})=>React.createElement('section',null,children),PageHeading:({children})=>React.createElement('header',null,children)},
  '@/components/signal-research':ui,'@/lib/signals/queries':{getSignal:async()=>signal({policyVersion})},'@/lib/signals/policy.mjs':{MACRO_IMPACT_MAP:[]}
 }).default;
 const current=render(await Page({searchParams:Promise.resolve({symbol:'ALPHA'})}));
 assert.match(current,/37\.5 base points/);assert.match(current,/30 base points/);assert.match(current,/15 base points/);assert.match(current,/7\.5 base points/);assert.match(current,/10 bonus points/);assert.match(current,/at least 15 complete verified observations/);assert.doesNotMatch(current,/News · 40 points|missing weights are never redistributed/);
 policyVersion='signals-v1-legacy';const legacy=render(await Page({searchParams:Promise.resolve({symbol:'ALPHA'})}));assert.match(legacy,/See each component above/);assert.doesNotMatch(legacy,/37\.5 base points/);
});
test('ideas require eligible levels and sort score then symbol without fake winners',()=>{const html=render(React.createElement(ui.TopIdeas,{signals:[signal({symbol:'BETA'}),signal({symbol:'ALPHA'}),signal({symbol:'MISSING',score:null,levels:null}),signal({symbol:'BLOCKED',score:99,levels:null})],unavailable:false}));assert.ok(html.indexOf('ALPHA')<html.indexOf('BETA'));assert.doesNotMatch(html,/MISSING|BLOCKED/);assert.match(html,/why\?symbol=ALPHA/);assert.match(render(React.createElement(ui.TopIdeas,{signals:[],unavailable:true})),/temporarily unavailable/);assert.match(render(React.createElement(ui.TopIdeas,{signals:[],unavailable:false})),/No stocks meet/);});
test('excluded evidence stays separate and untrusted headlines render as text',()=>{const html=render(React.createElement(ui.SignalEvidence,{signal:signal({evidence:[evidence({eligible:false,headline:'<script>steal()</script>',reason:'Independent corroboration missing'})]})}));assert.match(html,/Excluded or awaiting corroboration/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);assert.match(html,/rel="noopener noreferrer"/);});
test('shared levels have no personal amount and missing levels explain constraints',()=>{const html=render(React.createElement(ui.SignalLevels,{signal:signal()}));assert.match(html,/House rules revision 2/);assert.match(html,/Simulation, dummy money/);assert.doesNotMatch(html,/shares|₦10,000,000/);assert.match(render(React.createElement(ui.SignalLevels,{signal:signal({levels:null,reasons:['Price stale']})})),/Price stale/);});
test('chart dates without a price get a legend, never an invented marker',()=>{const points=[{tradeDate:'2026-11-25',price:10},{tradeDate:'2026-11-27',price:11}],html=render(React.createElement(chart.StockPriceChart,{points,evidence:[evidence(),evidence({articleId:'b',publishedAt:'2026-11-26T12:00:00Z'})],levels:signal().levels}));assert.equal((html.match(/<circle /g)||[]).length,1);assert.match(html,/No closing-price observation for this date/);assert.match(html,/Target 1/);assert.doesNotMatch(html,/#3fb950|#f85149/i);});
test('single close never draws synthetic price history',()=>{const html=render(React.createElement(chart.StockPriceChart,{points:[{tradeDate:'2026-11-27',price:11}],evidence:[evidence()],levels:null}));assert.match(html,/at least two verified/);assert.doesNotMatch(html,/<svg/);});

test('render real research cards as a responsive synthetic verification artifact',async()=>{
 if(!process.env.SIGNAL_UI_ARTIFACT)return;
 const {writeFileSync}=await import('node:fs');
 const css=readFileSync(new URL('../app/globals.css',import.meta.url),'utf8').replace(/^@import[^\n]*$/gm,'');
 const s=signal({evidence:[evidence(),evidence({articleId:'b',eligible:false,direction:'down',reason:'Awaiting corroboration'})]});
 const cards=React.createElement('main',{className:'content'},React.createElement('h1',null,'Stage 4 research · synthetic verification'),React.createElement('div',{className:'two-column section-gap'},...[[ui.ScoreBreakdown,'Score breakdown'],[ui.SignalEvidence,'Evidence'],[ui.RulesChecklist,'Rules checklist'],[ui.SignalLevels,'AI paper account levels']].map(([component,title])=>React.createElement('section',{className:'card',key:title},React.createElement('h2',null,title),React.createElement(component,{signal:s})))),React.createElement('p',{className:'source-note'},'AI powered news aggregator. Not financial advice.'));
 writeFileSync(process.env.SIGNAL_UI_ARTIFACT,`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>${render(cards)}</body></html>`);
});

test('same-date news groups into one actual-close marker and outage remains explicit',()=>{
 const html=render(React.createElement(chart.StockPriceChart,{points:[{tradeDate:'2026-11-25',price:10},{tradeDate:'2026-11-27',price:11}],evidence:[evidence(),evidence({articleId:'b'})],levels:null,unavailable:true}));
 assert.equal((html.match(/<circle /g)||[]).length,1);assert.match(html,/2 news stories on 2026-11-27/);assert.match(html,/Chart news is temporarily unavailable/);assert.match(html,/verified closing-price history remains visible/);
});


test('Stock chart uses full-history evidence independently of seven-day score evidence',async()=>{
 const calls=[],stock={name:'Alpha',symbol:'ALPHA',price:10,asOfLabel:'Close, Nov 27',stale:false};
 const Page=load('app/(protected)/stock/page.tsx',{
  '@/components/market-ui':{Card:({title,children})=>React.createElement('section',null,React.createElement('h2',null,title),children),PageHeading:()=>null},
  '@/components/news-cards':{NewsCards:()=>null},'@/lib/news/queries':{getNews:async()=>({stories:[],unavailable:false})},
  '@/lib/market/queries':{getPublicStock:async()=>stock,getPublicStockHistory:async()=>[{tradeDate:'2026-11-18',price:9},{tradeDate:'2026-11-27',price:10}]},
  '@/lib/signals/queries':{getSignal:async()=>signal({evidence:[]}),getChartEvidence:async(...args)=>{calls.push(args);return{unavailable:false,evidence:[evidence({headline:'Older validated ticker evidence',publishedAt:'2026-11-20T12:00:00Z'})]}}},
  '@/components/signal-research':ui,'@/components/stock-price-chart':chart,'@/app/(protected)/paper/actions':{proposePaper:async()=>{}}
 }).default;
 const html=render(await Page({searchParams:Promise.resolve({symbol:'ALPHA'})}));
 assert.deepEqual(calls,[['ALPHA','2026-11-18','2026-11-27']]);assert.match(html,/Older validated ticker evidence/);assert.match(html,/No closing-price observation for this date/);
});

test('Stock and Why shared summary display dated official sector provenance or explicit Unclassified evidence',()=>{
 const s=signal({sector:null,sectorEvidence:{date:'2026-11-27',url:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2027-11-2026.pdf',sha:'a'.repeat(64),version:'ngx-official-sections-v1'}});
 const html=render(React.createElement(ui.SignalSummary,{signal:s}));assert.match(html,/Unclassified/);assert.match(html,/Official NGX sections/);assert.match(html,/2026-11-27/);assert.match(html,/No approved mapping/);
 const absent=render(React.createElement(ui.SignalSummary,{signal:signal()}));assert.match(absent,/Verified sector-source evidence is unavailable/);
});
