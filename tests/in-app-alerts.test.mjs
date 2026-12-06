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

function load(path, deps, globals={}) {
 const source=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={}; const require=name=>{if(name==='@/lib/refresh/read-state')return {refreshReadFailed(){}};if(name==='@/lib/refresh/server')return {withRefreshReceipt:page=>page};if(name==='@/components/auto-refresh')return {RefreshForm:'form',RefreshToolbar:()=>null};if(!(name in deps)) throw Error(`Unexpected dependency ${name}`);return deps[name];};
 runInNewContext(`(function(exports,require){${js}\n})`,{console,...globals})(exports,require);return exports;
}

test('alert sink records supported events, logs failures, and never sends email',async()=>{
 const inserts=[];let fail=false;const errors=[];
 const admin=()=>({from:()=>({insert:async event=>{inserts.push(event);return {error:fail?{message:'secret'}:null}}})});
 const alerts=load('lib/alerts/index.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:admin},'@/lib/auth/session':{}},{console:{error:x=>errors.push(x)}});
 for(const kind of ['price_import_failed','llm_cap','auth_anomaly','job_failed','protection_unavailable']) assert.equal(await alerts.emitAlert({kind,detail:'An event occurred.'}),true);
 assert.equal(await alerts.emitAlert({kind:'bad',detail:'bad'}),false);
 fail=true;assert.equal(await alerts.emitAlert({kind:'job_failed',detail:'An event occurred.'}),false);
 assert.equal(inserts.length,5+1);assert.ok(errors.includes('Operational alert persistence failed'));assert.doesNotMatch(errors.join(' '),/secret/);
});

test('detailed alert reads require owner; member indicator selects id only',async()=>{
 let role='member',selected=[],orders=[],filtersSeen=[];
 const rows=[{id:'1',kind:'job_failed',detail:'sensitive detail',created_at:'2026-11-29T00:00:00Z'}];
 let acknowledged=false;
 const admin=()=>({from:()=>({select:fields=>{selected.push(fields);const filters=[];const q={is:(name,value)=>{assert.ok(['acknowledged_at','resolved_at'].includes(name));assert.equal(value,null);filters.push(name);filtersSeen.push(name);return q},order:(name,opts)=>{orders.push({name,opts});return q},limit:async()=>({data:acknowledged?[]:rows,error:null})};return q;}})});
 const session={requireUser:async()=>{if(role==='anonymous')throw Error('redirect')},requireOwner:async()=>{if(role!=='owner')throw Error('redirect')}};
 const alerts=load('lib/alerts/index.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:admin},'@/lib/auth/session':session});
 await assert.rejects(alerts.getOwnerAlerts(),/redirect/);assert.equal(await alerts.hasOperationalAlert(),true);assert.deepEqual(selected,['id']);
 role='anonymous';await assert.rejects(alerts.hasOperationalAlert(),/redirect/);await assert.rejects(alerts.getOwnerAlerts(),/redirect/);
 role='owner';assert.equal((await alerts.getOwnerAlerts())[0].detail,'sensitive detail');assert.equal(selected[1],'id,kind,detail,created_at,acknowledged_at,resolved_at,paper_summary');assert.deepEqual(orders.map(x=>x.name),['resolved_at','created_at']);assert.equal(orders[0].opts.nullsFirst,true);assert.ok(filtersSeen.includes('resolved_at'));
 acknowledged=true;assert.equal(await alerts.hasOperationalAlert(),false);
});

test('paper stale diagnostics explain their broader price and calendar meaning',async()=>{
 const deps={'react/jsx-runtime':jsx,'@/components/market-ui':{Card:({children})=>React.createElement('section',null,children),PageHeading:()=>null},'@/lib/alerts':{getOwnerAlerts:async()=>[{id:'one',detail:'Paper job summary',created_at:'2026-11-29T00:00:00Z',acknowledged_at:null,paper_summary:{job:'paper',counts:{stale:2,score_missing:1},top_symbols:['ALPHA']}}]},'./actions':{acknowledgeAlert:async()=>{}}};
 const Page=load('app/(protected)/alerts/page.tsx',deps).default;const html=renderToStaticMarkup(await Page());
 assert.match(html,/price missing, unverified or stale, or calendar unknown: 2/);assert.match(html,/score_missing: 1/);assert.match(html,/ALPHA/);
});

test('Wall displays details only to owner, with generic member indicator',async()=>{
 let role='member';let detailReads=0;
 const components={PageHeading:()=>null,Card:({children})=>React.createElement('section',null,children),Empty:()=>null,SectionLink:({children,href})=>React.createElement('a',{href},children)};
 const deps={'react/jsx-runtime':jsx,'@/components/market-strip':{MarketStrip:({cells})=>React.createElement('div',{className:'market-strip'},cells.map(c=>React.createElement('div',{key:c.id,className:'market-cell'},c.name+' '+c.value+' '+c.reason)))},'@/components/private-tracking':{GoalSummary:()=>null,WaitingPaper:()=>null},'@/components/wall-research':{WallIdeas:()=>null},'@/lib/portfolio/queries':{getGoalState:async()=>({goal:null})},'@/components/performance':{RaceDashboard:()=>null},'@/lib/race/queries':{getRaceState:async()=>({scope:'shared'})},'@/lib/reports/queries':{getForecastState:async()=>({latest:null,unavailable:false})},'@/lib/paper/queries':{getPaperState:async()=>({account:null,unavailable:false})},'@/components/forecast-report':{watTime:v=>v},'@/lib/signals/queries':{getSignals:async()=>({signals:[],unavailable:false})},'@/components/signal-research':{TopIdeas:()=>null},'@/lib/news/queries':{getNews:async()=>({stories:[],hasMore:false,unavailable:false})},'@/components/news-cards':{NewsCards:()=>null},'@/components/market-ui':components,'@/lib/auth/session':{requireUser:async()=>({role})},'@/lib/alerts':{getWallOperationalAlert:async()=>{if(role==='owner')detailReads++;return {active:true,detail:role==='owner'?'owner only secret':null}}},'@/components/market-heatmap':{SectorTreemap:()=>null},'@/lib/market-strip/queries':{getMarketStrip:async()=>buildStrip([],[],[])},'@/lib/market/provider':{ownerQuotes:async()=>[],ownerEvents:async()=>[],ownerFacts:async()=>[]},'@/lib/market/provider-quotes.mjs':{newerQuotes:()=>[]},'@/lib/market/heatmap':{getWallHeatmap:async()=>unavailableHeatmap()},'@/lib/market/queries':{getPublicMarket:async()=>({enabled:true,prices:[],latestImportFailed:false})}};
 const {default:Wall}=load('app/(protected)/page.tsx',deps);
 let html=renderToStaticMarkup(await Wall());assert.match(html,/An operational event needs attention/);assert.doesNotMatch(html,/owner only secret/);assert.equal(detailReads,0);
 role='owner';html=renderToStaticMarkup(await Wall());assert.match(html,/owner only secret/);assert.match(html,/href="\/alerts"/);assert.equal(detailReads,1);
});

test('only an owner can acknowledge a valid alert',async()=>{
 let role='member',writes=0;
 const action=load('app/(protected)/alerts/actions.ts',{'next/cache':{revalidatePath:()=>{}},'@/lib/auth/session':{requireOwner:async()=>{if(role!=='owner')throw Error('denied')}},'@/lib/auth/supabase':{adminClient:()=>({from:()=>({update:()=>({eq:()=>({is:async()=>{writes++;return {error:null}}})})})})}});
 const form={get:()=> 'be22ab21-24d1-4ab8-a812-987654321abc'};
 await assert.rejects(action.acknowledgeAlert(form),/denied/); assert.equal(writes,0);
 role='owner'; await assert.rejects(action.acknowledgeAlert({get:()=> 'not-a-uuid'}),/Invalid alert/); assert.equal(writes,0);
 await action.acknowledgeAlert(form); assert.equal(writes,1);
});

test('scheduled job failure emits a generic in-app alert after runner rejection',async()=>{
 const events=[];
 class ResponseMock { constructor(body,init){this.body=body;this.status=init.status} }
 const deps={'next/server':{NextResponse:ResponseMock},'@/lib/auth/supabase':{adminClient:()=>({from:()=>({select:()=>({eq:()=>({eq:()=>({maybeSingle:async()=>({data:{is_trading_day:true},error:null})}),maybeSingle:async()=>({data:{enabled:true},error:null})})})})})},'@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>true},'@/lib/market/dec1-evening-runner':{runDec1EveningRecovery:async()=>false,dec1EveningInertTick:()=>false},'@/lib/market/late-history':{runLateHistory:async()=>{}},'@/lib/market/publication-runner':{runPublicationCheck:async()=>{throw Error('private runner detail')}},'@/lib/market/scheduler-runner.mjs':{runScheduledImport:async()=>503},'@/lib/market-strip/ngx-bundle':{importDailyBundle:async()=>{}},'@/lib/market/official-parser.mjs':{officialSummaryUrl:()=>''},'@/lib/alerts':{emitAlert:async event=>{events.push(event);return true}}};
 const {GET}=load('app/api/internal/ngx-eod/route.ts',deps,{process:{env:{CRON_SECRET:'test'}}});
 const result=await GET({headers:new Headers({authorization:'Bearer test'}),nextUrl:{search:''}});
 assert.equal(result.status,503);assert.equal(events.length,1);assert.equal(events[0].kind,'job_failed');assert.doesNotMatch(JSON.stringify(events),/private runner detail/);
});

test('disabled collection or flag lookup failure never runs a job',async()=>{
 for (const flag of [{data:{enabled:false},error:null},{data:null,error:new Error('db')}]) {
  const events=[];let calls=0;
  class ResponseMock { constructor(body,init){this.body=body;this.status=init.status} }
  const deps={'next/server':{NextResponse:ResponseMock},'@/lib/auth/supabase':{adminClient:()=>({from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>flag})})})})},'@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>true},'@/lib/market/dec1-evening-runner':{runDec1EveningRecovery:async()=>false,dec1EveningInertTick:()=>false},'@/lib/market/late-history':{runLateHistory:async()=>{}},'@/lib/market/publication-runner':{runPublicationCheck:async()=>{calls++;throw Error('Should not run')}},'@/lib/market/scheduler-runner.mjs':{runScheduledImport:async()=>{calls++;return 503}},'@/lib/market-strip/ngx-bundle':{importDailyBundle:async()=>{}},'@/lib/market/official-parser.mjs':{officialSummaryUrl:()=>''},'@/lib/alerts':{emitAlert:async e=>{events.push(e);return true}}};
  const {GET}=load('app/api/internal/ngx-eod/route.ts',deps,{process:{env:{CRON_SECRET:'test'}},console:{error:()=>{}}});
  const result=await GET({headers:new Headers({authorization:'Bearer test'}),nextUrl:{search:''}});
  assert.equal(result.status,flag.error?503:204);assert.equal(calls,0);assert.equal(events.length,0);
 }
});

test('classification alert keys use only the narrow deduplicating RPC and reject invalid scope or dates',async()=>{
 const calls=[],errors=[];let fail=false;
 const alerts=load('lib/alerts/index.ts',{'server-only':{},'@/lib/auth/session':{},'@/lib/auth/supabase':{adminClient:()=>({rpc:async(name,args)=>{calls.push({name,args});return{data:true,error:fail?{message:'private raw failure'}:null};},from:()=>{throw Error('Dedupe must not use a raw insert');}})}},{console:{error:x=>errors.push(x)}});
 const event={kind:'job_failed',detail:'Closing prices were saved, but the sector update could not be confirmed.',dedupeKey:'sector-classification:2026-11-30:'+ 'a'.repeat(64)+':ngx-official-sections-v1'};
 assert.equal(await alerts.emitAlert(event),true);assert.equal(calls[0].name,'market_record_sector_failure');assert.equal(calls[0].args.p_date,'2026-11-30');assert.equal(calls[0].args.p_sha,'a'.repeat(64));
 for(const e of[{...event,kind:'price_import_failed'},{...event,dedupeKey:event.dedupeKey.replace('2026-11-30','2026-02-30')},{...event,dedupeKey:'untrusted'},{...event,dedupeKey:3}])assert.equal(await alerts.emitAlert(e),false);
 assert.equal(calls.length,1);fail=true;assert.equal(await alerts.emitAlert(event),false);assert.doesNotMatch(errors.join(' '),/private raw failure/);
});
