import {sectorHeatmap} from '../lib/market/heatmap.mjs';
import {buildStrip} from '../lib/market-strip/display.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
function load(path,deps) {
 const js=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{console,Date,Map,Number,encodeURIComponent})(exports,name=>{if(name==='@/lib/refresh/read-state')return {refreshReadFailed(){}};if(name==='@/lib/refresh/server')return {withRefreshReceipt:page=>page};if(name==='@/components/auto-refresh')return {RefreshForm:'form',RefreshToolbar:()=>null};if(!(name in deps))throw Error(`Unexpected dependency ${name}`);return deps[name]});return exports;
}
const Link=({href,children,...props})=>React.createElement('a',{href,...props},children);
const {MarketHeatmap,SectorTreemap}=load('components/market-heatmap.tsx',{'@/lib/market/heatmap.mjs':{sectorHeatmap},'react/jsx-runtime':jsx,'@/components/market-strip':{MarketStrip:({cells})=>React.createElement('div',{className:'market-strip'},cells.map(c=>React.createElement('div',{key:c.id,className:'market-cell'},c.name+' '+c.value+' '+c.reason)))},'next/link':{__esModule:true,default:Link}});
const row=(symbol,sector,changePct=null)=>({symbol,sector,changePct,price:108,asOfLabel:'Close, Nov 27',stale:true});
test('heatmap includes every price exactly once despite absent sectors and missing change',()=>{
 const prices=[row('ALPHA',null),row('BETA','  '),row('GAMMA',undefined,2),row('DELTA','Banking',-1),row('EPSILON',' Banking ',0)];
 const html=renderToStaticMarkup(React.createElement(MarketHeatmap,{prices}));
 assert.equal((html.match(/class="heatmap-cell/g)||[]).length,5);
 for(const p of prices)assert.equal((html.match(new RegExp(`href="/stock\\?symbol=${p.symbol}"`,'g'))||[]).length,1);
 assert.equal((html.match(/<h3>Unclassified<\/h3>/g)||[]).length,1);assert.equal((html.match(/<h3>Banking<\/h3>/g)||[]).length,1);
 assert.match(html,/₦108\.00/);assert.match(html,/Close, Nov 27/);assert.match(html,/Stale/);assert.match(html,/Change unavailable/);assert.match(html,/2\.00%/);assert.match(html,/Source: NGX, end of day/);
 assert.match(renderToStaticMarkup(React.createElement(MarketHeatmap,{prices:[]})),/Price unavailable/);
});
function alertFixture() {
 const state={role:'owner',success:'2026-11-29T12:18:37.384224+00:00',failSuccess:false,failAlerts:false,filters:[],selected:[],rows:[]};
 const db={from(table){let fields='',filter='';const nulls=[];const q={select(value){fields=value;return q},eq(){return q},is(key){nulls.push(key);return q},or(value){filter=value;state.filters.push(value);return q},order(){return q},async limit(){
  if(table==='market_import_runs')return {data:state.success===null?[]:[{observed_at:state.success}],error:state.failSuccess?Error('db'):null};
  state.selected.push(fields);
  let rows=state.rows.filter(r=>nulls.every(key=>!r[key]));
  if(filter){const boundary=filter.split('created_at.gte.')[1];rows=rows.filter(r=>r.kind!=='price_import_failed'||r.created_at>=boundary)}
  return {data:rows.slice().sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,1).map(r=>fields==='id'?{id:r.id}:{id:r.id,detail:r.detail}),error:state.failAlerts?Error('db'):null};
 }};return q}};
 const alerts=load('lib/alerts/index.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/auth/session':{requireUser:async()=>{if(state.role==='anonymous')throw Error('denied');return {role:state.role}}}});
 return {state,alerts};
}
const failure=(created_at,kind='price_import_failed')=>({id:created_at,created_at,kind,detail:'Historical failure',acknowledged_at:null});
test('only a strictly later successful import recovers old price alerts without modifying history',async()=>{
 const {state,alerts}=alertFixture();state.rows=[failure('2026-11-29T12:09:12.000000+00:00')];
 const before=JSON.stringify(state.rows);assert.equal((await alerts.getWallOperationalAlert()).active,false);assert.equal(JSON.stringify(state.rows),before);
 state.rows.push(failure(state.success));assert.equal((await alerts.getWallOperationalAlert()).active,true);
 state.rows=[failure('2026-11-29T12:19:00.000000+00:00')];assert.equal((await alerts.getWallOperationalAlert()).active,true);
 state.success=null;assert.equal((await alerts.getWallOperationalAlert()).active,true);
});
test('unrelated active alerts survive recovery; members read id only and receive no details',async()=>{
 const {state,alerts}=alertFixture();state.rows=[failure('2026-11-29T12:09:00.000000+00:00'),failure('2026-11-29T12:10:00.000000+00:00','auth_anomaly')];
 assert.equal((await alerts.getWallOperationalAlert()).detail,'Historical failure');
 state.role='member';const result=await alerts.getWallOperationalAlert();assert.equal(result.active,true);assert.equal(result.detail,null);assert.equal(state.selected.at(-1),'id');
 state.rows[1].acknowledged_at='2026-11-29T13:00:00Z';assert.equal((await alerts.getWallOperationalAlert()).active,false);
 state.role='anonymous';await assert.rejects(alerts.getWallOperationalAlert(),/denied/);
});
test('status lookup and alert failures cannot claim recovery; unsafe timestamps never enter a filter',async()=>{
 for(const key of ['failSuccess','failAlerts']){const {state,alerts}=alertFixture();state[key]=true;assert.equal((await alerts.getWallOperationalAlert()).active,null)}
 const {state,alerts}=alertFixture();state.success='2026-11-29T12:18:00Z,kind.eq.auth_anomaly';assert.equal((await alerts.getWallOperationalAlert()).active,null);assert.equal(state.filters.length,0);
});
test('success lookup is scoped independently to NGX successful runs',async()=>{
 const calls=[];const q={select(v){calls.push(['select',v]);return q},eq(k,v){calls.push(['eq',k,v]);return q},order(){return q},is(){return q},async limit(){return {data:[],error:null}}};
 const alerts=load('lib/alerts/index.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>({from:table=>{calls.push(['from',table]);return q}})},'@/lib/auth/session':{requireUser:async()=>({role:'member'})}});
 assert.equal((await alerts.getWallOperationalAlert()).active,false);assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='status'&&c[2]==='success'));assert.ok(calls.some(c=>c[0]==='eq'&&c[1]==='market'&&c[2]==='NGX'));
});
test('rendered Wall clears recovered banner while showing unknown-sector summary and honest indicators',async()=>{
 const {state,alerts}=alertFixture();state.rows=[failure('2026-11-29T12:09:00.000000+00:00')];
 const components={PageHeading:({title})=>React.createElement('h1',null,title),Card:({title,children})=>React.createElement('section',null,React.createElement('h2',null,title),children),Empty:()=>null,SectionLink:Link};
 const {default:Wall}=load('app/(protected)/page.tsx',{'react/jsx-runtime':jsx,'@/components/market-strip':{MarketStrip:({cells})=>React.createElement('div',{className:'market-strip'},cells.map(c=>React.createElement('div',{key:c.id,className:'market-cell'},c.name+' '+c.value+' '+c.reason)))},'@/components/private-tracking':{GoalSummary:()=>null,WaitingPaper:()=>null},'@/components/wall-research':{WallIdeas:()=>null},'@/lib/portfolio/queries':{getGoalState:async()=>({goal:null})},'@/components/performance':{RaceDashboard:()=>null},'@/lib/race/queries':{getRaceState:async()=>({scope:'shared'})},'@/lib/reports/queries':{getForecastState:async()=>({latest:null,unavailable:false})},'@/lib/paper/queries':{getPaperState:async()=>({account:null,unavailable:false})},'@/components/forecast-report':{watTime:v=>v},'@/lib/signals/queries':{getSignals:async()=>({signals:[],unavailable:false}),getSignal:async()=>null},'@/components/signal-research':{TopIdeas:()=>null,SignalSummary:()=>null,SignalLevels:()=>null,RulesChecklist:()=>null},'@/components/stock-price-chart':{StockPriceChart:()=>null},'@/lib/news/queries':{getNews:async()=>({stories:[],hasMore:false,unavailable:false})},'@/components/news-cards':{NewsCards:()=>null},'@/components/market-ui':components,'@/components/market-heatmap':{MarketHeatmap,SectorTreemap},'@/lib/auth/session':{requireUser:async()=>({role:state.role})},'@/lib/market-strip/queries':{getMarketStrip:async()=>buildStrip([],[],[])},'@/lib/market/provider':{ownerQuotes:async()=>[],ownerEvents:async()=>[],ownerFacts:async()=>[]},'@/lib/market/provider-quotes.mjs':{newerQuotes:()=>[]},'@/lib/market/heatmap':{getWallHeatmap:async()=>({verified:true,backendError:false,session:{date:'2026-11-24',count:1},current:[{...row('ALPHA',null),stale:false,tradeDate:'2026-11-24',marketCap:null}],coverage:[]})},'@/lib/market/queries':{getPublicMarket:async()=>({enabled:true,prices:[row('ALPHA',null)],latestImportFailed:Boolean(state.latestImportFailed)})},'@/lib/alerts':alerts});
 let html=renderToStaticMarkup(await Wall());assert.doesNotMatch(html,/status-banner|Historical failure/);assert.match(html,/Unclassified/);assert.match(html,/Unweighted current coverage/);assert.match(html,/Official source collection has not been activated/);assert.equal((html.match(/class="market-cell"/g)||[]).length,6);assert.match(html,/href="\/screener"/);
 state.rows.push(failure('2026-11-29T12:19:00.000000+00:00'));html=renderToStaticMarkup(await Wall());assert.match(html,/Historical failure/);
 state.rows.push({...failure('2026-11-29T12:20:00.000000+00:00','job_failed'),detail:'Historical NGX imports need owner review.'});state.latestImportFailed=true;html=renderToStaticMarkup(await Wall());assert.match(html,/The latest price import failed/);assert.doesNotMatch(html,/Historical NGX imports need owner review/);state.latestImportFailed=false;html=renderToStaticMarkup(await Wall());assert.match(html,/Historical NGX imports need owner review/);
 state.role='member';html=renderToStaticMarkup(await Wall());assert.match(html,/An operational event needs attention/);assert.doesNotMatch(html,/Historical failure/);
 state.role='owner';state.failSuccess=true;html=renderToStaticMarkup(await Wall());assert.match(html,/Operational status is temporarily unavailable/);
});

test('resolved news failures do not drive Wall status or change history',async()=>{
 const {state,alerts}=alertFixture();state.rows=[{...failure('2026-11-29T13:00:00Z','job_failed'),resolved_at:'2026-11-29T13:30:00Z'}];
 const before=JSON.stringify(state.rows);assert.equal((await alerts.getWallOperationalAlert()).active,false);assert.equal(JSON.stringify(state.rows),before);
 state.rows.push(failure('2026-11-29T13:40:00Z','auth_anomaly'));assert.equal((await alerts.getWallOperationalAlert()).active,true);
});

test('stale stored session appears only outside current heatmap weights',()=>{
 const stale={...row('ALPHA','Banking'),tradeDate:'2026-12-03',marketCap:100};const state={verified:true,backendError:false,session:{date:'2026-12-03',count:1},current:[stale],coverage:[]};const html=renderToStaticMarkup(React.createElement(SectorTreemap,{state}));assert.match(html,/Outside current weights/);assert.match(html,/Stale/);assert.doesNotMatch(html,/Unweighted current coverage/);assert.doesNotMatch(html,/1 current stocks/);
});
