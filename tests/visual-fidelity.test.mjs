// Browser artifacts are opt-in, synthetic and outside the production application.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fixture,populated,harness} from './stage7-ui.test.mjs';
const screens=['','news','screener','stock','why','forecast','paper','paper/mine'];
function realistic(){
 const f=populated();f.user.email='owner@example.test';f.portfolio.positions[0].name='Alpha Company';f.portfolio.positions[0].quantity='100';f.goal.currentValue='1142000.00';f.goal.progressPct='14.200000';f.goal.goal.startValue='1000000.00';f.goal.goal.targetValue='2000000.00';f.goal.history[0].value='1100000.00';f.goal.history[1].value='1142000.00';f.paper.account={id:'synthetic-paper',openedAt:'2026-11-24T10:00:00Z',availableCash:'850000.00',reservedCash:'100000.00',cash:'950000.00',openingCash:'1000000.00',equity:'1040000.00',realizedPnl:'10000.00',unrealizedPnl:'30000.00',drawdown:'2.00',valuationDate:'2026-11-24',paused:false};
 f.news[0].headline='Alpha Company publishes quarterly results';f.news=Array.from({length:5},(_,i)=>({...f.news[0],id:'synthetic-story-'+i,headline:['Alpha Company publishes quarterly results','Central bank publishes a monetary policy update','New company filing records a dividend declaration','Manufacturers report changes in operating demand','Oil-market developments affect sector outlook'][i]}));
 f.signals[0]={...f.signals[0],policyVersion:'synthetic',coverage:100,asOf:'2026-11-24T16:00:00Z',components:[{name:'News',value:32,max:40,reason:'Synthetic corroborated evidence'},{name:'Momentum',value:20,max:25,reason:'Synthetic verified observations'},{name:'Fundamentals',value:16,max:20,reason:'Synthetic sourced inputs'},{name:'Volume',value:8,max:10,reason:'Synthetic observations'},{name:'Liquidity',value:5,max:5,reason:'Synthetic observations'}],checklist:[{label:'Fresh prices',status:'pass',detail:'Synthetic close'},{label:'Independent evidence',status:'pass',detail:'Synthetic corroboration'}],reasons:[],evidence:[],fundamental:null};
 f.market.prices=['Banking','Telecom','Industrial goods','Oil & gas','Consumer goods','Agriculture','Insurance','Healthcare'].map((sector,i)=>({...f.market.prices[0],symbol:i?'TEST'+i:'ALPHA',name:'Synthetic '+sector,sector,marketCap:10000000000/(i+1),score:81-i,dividendYield:6+i/10,pe:8,liquid:true,changePct:i%3===0?-1.2:0.8})); f.signals=Array.from({length:4},(_,i)=>({...f.signals[0],symbol:i?'TEST'+i:'ALPHA',name:'Synthetic company '+i}));
 f.history=[{tradeDate:'2026-11-23',price:105},{tradeDate:'2026-11-24',price:108}];
 const claim={text:'Synthetic research headline from stored evidence.',evidence:['source-one']};
 f.report={id:'fixture-report',createdAt:'2026-11-24T16:15:00Z',cutoff:'2026-11-24T16:00:00Z',trigger:'post_close',sourceCount:1,provider:'synthetic',model:'fixture',policyVersion:'fixture',facts:[],sources:[{id:'source-one',sourceName:'Synthetic Publisher',headline:'Synthetic quarterly results',publishedAt:'2026-11-24T12:00:00Z',url:'https://example.test/story'}],content:{headline:claim,whatChanged:[claim],buyNow:[],trim:[],sellWatch:[],hold:[],bull:[claim],base:[claim],bear:[claim],risks:[claim],calendar:[]}};
 return f;
}
test('Wall retains reference frames without fabricated observations or weighted sector claims',async()=>{
 const h=harness(fixture()),html=await h.page('app/(protected)/page.tsx');
 assert.match(html,/wall-topbar/);assert.match(html,/goal-plot-frame/);assert.match(html,/No history is estimated/);assert.match(html,/sector-treemap/);assert.doesNotMatch(html,/<polyline|brand-mark|YOUR MARKET, CLEARER/);
 const f=realistic(),p=await harness(f).page('app/(protected)/page.tsx');assert.match(p,/Size by recorded market cap/);assert.match(p,/Banking/);assert.match(p,/sector-tile move-up/); const missing=realistic();missing.market.prices[0].sector=null;missing.market.prices[0].marketCap=null;const neutral=await harness(missing).page('app/(protected)/page.tsx');assert.match(neutral,/Market-cap weights unavailable; neutral groups shown/);assert.match(neutral,/Unclassified/);assert.equal((p.match(/<circle /g)||[]).length,2);
});
test('Screener view switch preserves filters and advanced inputs',async()=>{
 const h=harness(realistic());let html=await h.page('app/(protected)/screener/page.tsx',{q:'Alpha',view:'heatmap',price_min:'50'});assert.match(html,/name="price_min"[^>]*value="50"/);assert.match(html,/advanced-filters/);assert.match(html,/q=Alpha&amp;view=table&amp;price_min=50/);assert.match(html,/heatmap-cell/);assert.doesNotMatch(html,/aria-label="Screener results"/);
 html=await h.page('app/(protected)/screener/page.tsx',{q:'Alpha'});assert.match(html,/aria-label="Screener results"/);assert.doesNotMatch(html,/heatmap-cell/);
});
test('render seven real page types in populated and unavailable states only when requested',async()=>{
 if(process.env.VISUAL_RENDER!=='1')return;
 const dir='/private/tmp/ngxwall-visual-fidelity';mkdirSync(dir,{recursive:true});
 const css=readFileSync(new URL('../app/globals.css',import.meta.url),'utf8').replace(/@import "tailwindcss";/,'')+readFileSync(new URL('../app/visual-system.css',import.meta.url),'utf8');
 for(const state of ['populated','empty'])for(const name of screens){const f=state==='populated'?realistic():fixture();f.path='/'+name;const h=harness(f),html=await h.shell(`app/(protected)/${name?name+'/':''}page.tsx`,name==='stock'||name==='why'?{symbol:'ALPHA'}:{});writeFileSync(`${dir}/${(name||'wall').replace('/','-')}-${state}.html`,`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>SYNTHETIC visual fixture</title><style>${css}</style></head><body><div style="position:fixed;right:4px;bottom:76px;z-index:100;background:#151b23;font:10px Inter;color:#c9d1d9;padding:2px 6px">SYNTHETIC LOCAL FIXTURE</div>${html}</body></html>`);}
 // Strip executable reference material; preserve only static visual markup/styles.
 for(const name of ['Desktop','Main','News','Screener','Stock','Why','Forecast','Paper']){const source=readFileSync(new URL(`../design/mockups/${name}.dc.html`,import.meta.url),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<\/?(?:x-dc|helmet)[^>]*>/g,'');writeFileSync(`${dir}/reference-${name.toLowerCase()}.html`,source);}
});

test('Stock period query rejects inherited keys and selects only observed closes',async()=>{
 const f=populated();f.signals=[];f.history=[{tradeDate:'2025-01-02',price:90},{tradeDate:'2026-09-01',price:100},{tradeDate:'2026-11-20',price:105},{tradeDate:'2026-11-24',price:108}];
 for(const period of ['toString','constructor','__proto__','invalid']){
  const html=await harness(f).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA',period});
  assert.match(html,/Verified closing prices from 2026-09-01 to 2026-11-24/);assert.doesNotMatch(html,/NaN|Invalid Date/);
 }
 const html=await harness(f).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA',period:'1M'});
 assert.match(html,/Verified closing prices from 2026-11-20 to 2026-11-24/);assert.match(html,/latest 260 verified closes/);assert.match(html,/aria-disabled="true"[^>]*title="Five-year history is unavailable/);assert.doesNotMatch(html,/href="[^"]*period=5Y/);const fallback=await harness(f).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA',period:'5Y'});assert.match(fallback,/<a (?=[^>]*href="[^"]*period=1Y")(?=[^>]*aria-current="page")/);
});

test('Wall sector coverage keeps an amber Stale badge with the actual as-of date',async()=>{
 const f=realistic();f.market.prices[0].stale=true;
 const html=await harness(f).page('app/(protected)/page.tsx');
 assert.match(html,/class="stale-badge">Stale<\/span> · As of Close, Nov 24/);
 assert.match(html,/Market-cap weights unavailable; neutral groups shown/);
});

test('Stock consolidated plan keeps explicit shared AI research scope',async()=>{
 const html=await harness(realistic()).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA'});
 assert.match(html,/<h3 class="plan-scope">AI paper account levels<\/h3>/);
});

test('Wall bounds the five-story fixture to two enriched previews while News retains all five',async()=>{
 const html=await harness(realistic()).page('app/(protected)/page.tsx');
 assert.equal((html.match(/class="news-story"/g)||[]).length,2);assert.equal((html.match(/class="news-summary"/g)||[]).length,2);assert.equal((html.match(/Why it matters:/g)||[]).length,2);assert.equal((html.match(/Event type: earnings/g)||[]).length,2);assert.equal((html.match(/href="https:\/\/example.test\/story"/g)||[]).length,2);assert.match(html,/Latest 2 stories · View all news for the complete feed/);const all=await harness(realistic()).page('app/(protected)/news/page.tsx');assert.equal((all.match(/class="news-story"/g)||[]).length,5);
});
