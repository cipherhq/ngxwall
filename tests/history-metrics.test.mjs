import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {harness,populated} from './stage7-ui.test.mjs';

test('Stock displays honest closing-range coverage, metric provenance and stale as-of',async()=>{
 const f=populated();f.signals=[];Object.assign(f.market.prices[0],{changePctSource:'derived',movingAverage50:102.125,volumeRatio20:2,observedCloseMin:82,observedCloseMax:110,historyFirst:'2026-09-01',historyLast:'2026-11-24',historyObserved:60,historyExpected:260,historyCalendarKnown:true,historyComplete:false,stale:true});
 const html=await harness(f).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA'});
 for(const text of ['Observed close range','History coverage','60 observed sessions / 260 expected','Partial','Derived from adjacent verified closes','50-session close average','Metrics as of 2026-11-24 · Stale','not an intraday high/low'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/52-week high|52-week low/);
});
test('Stock leaves missing metrics unavailable and never displays fabricated zeros',async()=>{
 const f=populated();f.signals=[];const html=await harness(f).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA'});
 assert.match(html,/50-session close average<\/dt><dd>Unavailable/);assert.match(html,/Observed close range<\/dt><dd>Unavailable/);assert.match(html,/History coverage<\/dt><dd>Unavailable/);
});

test('Stock supports older projections with omitted metric fields without throwing or inventing values',async()=>{
 const f=populated();f.signals=[];
 f.market.prices=[{name:'Alpha',symbol:'ALPHA',price:10,asOfLabel:'Close, Nov 27',stale:false}];
 const html=await harness(f).page('app/(protected)/stock/page.tsx',{symbol:'ALPHA'});
 for(const label of ['Daily change','Volume / prior 20-session average','50-session close average','Observed close range','History coverage'])assert.ok(html.includes(`${label}</dt><dd>Unavailable`),label);
 assert.match(html,/Metrics as of Unavailable/);assert.doesNotMatch(html,/undefined|NaN|0 observed sessions/);
});

test('decimal metrics obey complete-session, exact windows, calendar and intraday fences',{skip:process.env.HISTORY_METRICS_DISPOSABLE_DATABASE!=='1'},()=>{
 const sql=readFileSync(new URL('../supabase/tests/history_metrics.sql',import.meta.url),'utf8');
 const result=spawnSync('psql',['-X','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8',env:process.env});
 assert.equal(result.status,0,result.stdout+'\n'+result.stderr);
});
