import test from 'node:test';import assert from 'node:assert/strict';
import {computeSignal,newsContribution,averageDailyValue20,latestFundamental,rankIdeas,MACRO_IMPACT_MAP,safeEvidenceUrl} from '../lib/signals/policy.mjs';
const now=new Date('2026-11-29T12:00:00Z');
const calendar=[];for(let i=0;i<65;i++){const d=new Date('2026-09-26T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);calendar.push({calendar_date:d.toISOString().slice(0,10),is_trading_day:![0,6].includes(d.getUTCDay())});}
const prior=calendar.filter(x=>x.calendar_date<'2026-11-27'&&x.is_trading_day).slice(-20);
const history=prior.map((d,i)=>({market:'NGX',currency:'NGN',symbol:'ALPHA',trade_date:d.calendar_date,close:i===0?100:120,volume:1000000}));
const stock={symbol:'ALPHA',name:'Alpha Plc',sector:'Banking',market:'NGX',currency:'NGN',price:120,tradeDate:'2026-11-27',stale:false,volume:2000000};
const houseRules={stopPct:10,target1Pct:15,target2Pct:30,pauseNewTrades:false};
const fundamentals=[{id:'f1',market:'NGX',currency:'NGN',symbol:'ALPHA',pe:5,dividend_yield:10,as_of:'2026-11-27',source_url:'https://example.test/filing',created_at:'2026-11-28T12:00:00Z'}];
const sources=[{id:'a',name:'Publisher A',publisher_group:'a',independence_verified:true,source_type:'news'},{id:'b',name:'Publisher B',publisher_group:'b',independence_verified:true,source_type:'news'}];
const articles=sources.map((s,i)=>({id:`article${i}`,cluster_id:'event1',source_id:s.id,headline:'Alpha earnings rise',url:`https://example.test/${i}`,published_at:'2026-11-28T12:00:00Z'}));
const tags=articles.map((a,i)=>({id:`tag${i}`,article_id:a.id,created_at:'2026-11-28T12:01:00Z',sentiment:1,impact:5,horizon:7,confidence:1,tickers:[{symbol:'ALPHA',direction:'up'}]}));
const input=()=>({calendar,history,articles,tags,sources,fundamentals,houseRules,houseRevision:2,now});
test('fully qualified deterministic synthetic signal uses all five weights and house reference levels',()=>{
 const s=computeSignal(stock,input());assert.equal(s.score,100);assert.equal(s.coverage,100);assert.deepEqual(s.components.map(x=>[x.max,x.value]),[[10,10],[37.5,37.5],[30,30],[15,15],[7.5,7.5]]);assert.deepEqual(s.levels,{entry:120,stop:108,target1:138,target2:156,rulesRevision:2});assert.ok(s.evidence.every(e=>e.eligible));assert.equal(s.sentiment,'positive');
 assert.equal(s.avgDailyValue,119000000);assert.equal(s.liquid,true);
});
test('optional fundamentals and news stay null but available inputs are normalized',()=>{
 const s=computeSignal(stock,{...input(),fundamentals:[],articles:[],tags:[]});assert.equal(s.score,100);assert.equal(s.coverage,100);assert.equal(s.components[2].value,null);assert.ok(s.levels);assert.equal(rankIdeas([s]).length,1);
 const incomplete=computeSignal(stock,{...input(),articles:[],tags:[]});assert.equal(incomplete.score,100);assert.equal(incomplete.coverage,100);assert.ok(incomplete.levels);
});
test('neutral and conflicting news cancel to exactly5/10; zero contribution remains real data',()=>{
 const neutral=computeSignal(stock,{...input(),tags:tags.map(t=>({...t,sentiment:0}))});assert.equal(neutral.components[0].value,5);assert.equal(neutral.sentiment,'neutral');
 const conflict=computeSignal(stock,{...input(),tags:[tags[0],{...tags[1],tickers:[{symbol:'ALPHA',direction:'down'}]}]});assert.equal(conflict.components[0].value,5);
 const zero=computeSignal({...stock,volume:0},input());assert.equal(zero.components[3].value,0);assert.equal(zero.liquid,false);assert.equal(zero.levels,null);
});
test('news corroboration is per exact ticker, verified independent group and validated article',()=>{
 for(const changed of [
  {sources:[sources[0],{...sources[1],publisher_group:'a'}]},
  {sources:[sources[0],{...sources[1],independence_verified:false}]},
  {tags:[tags[0],{...tags[1],tickers:[{symbol:'OTHER',direction:'up'}]}]},
  {tags:[tags[0]]},
  {tags:[tags[0],{...tags[1],confidence:.49}]},
  {tags:[tags[0],{...tags[1],impact:6}]},
 ]){const x={...input(),...changed};assert.equal(newsContribution('ALPHA',x.articles,x.tags,x.sources,now).normalized,null);}
});
test('a publisher policy changed after the score cutoff cannot corroborate an earlier signal',()=>{
 const changed=[sources[0],{...sources[1],score_policy_updated_at:'2026-11-29T12:00:01Z'}];
 assert.equal(newsContribution('ALPHA',articles,tags,changed,now).normalized,null);
});
test('publisher duplicates count once and do not overweight one group or another cluster',()=>{
 const extra={...articles[0],id:'duplicate'},extraTag={...tags[0],id:'tagduplicate',article_id:'duplicate',created_at:'2026-11-28T12:02:00Z'};
 const n=newsContribution('ALPHA',[...articles,extra],[...tags,extraTag],sources,now);assert.equal(n.normalized,1);assert.equal(n.evidence.filter(e=>e.eligible).length,2);assert.equal(n.evidence.filter(e=>e.reason.includes('Duplicate')).length,1);
});
test('social members need independently tagged verified official filing; publisher label is authoritative',()=>{
 const social=sources.map(s=>({...s,source_type:'social'}));assert.equal(newsContribution('ALPHA',articles,tags,social,now).normalized,null);
 const filing=[social[0],{...sources[1],source_type:'filing'}];assert.equal(newsContribution('ALPHA',articles,tags,filing,now).normalized,1);
 const extraSource={...sources[0],id:'social',publisher_group:'social',source_type:'social'},a={...articles[0],id:'socialArticle',source_id:'social'},t={...tags[0],id:'socialTag',article_id:'socialArticle'};
 const n=newsContribution('ALPHA',[...articles,a],[...tags,t],[...sources,extraSource],now);assert.equal(n.normalized,1);assert.equal(n.evidence.find(e=>e.articleId===a.id).eligible,false);
});
test('future articles/tags and expired horizon cannot corroborate; horizon0 uses WAT date',()=>{
 const modified=(a,t)=>newsContribution('ALPHA',[articles[0],{...articles[1],...a}],[tags[0],{...tags[1],...t}],sources,now);
 assert.equal(modified({published_at:'2026-11-29T12:00:01Z'},{}).normalized,null);
 assert.equal(modified({},{created_at:'2026-11-29T12:00:01Z'}).normalized,null);
 assert.equal(modified({}, {horizon:0}).normalized,null);
 assert.equal(modified({published_at:'2026-11-22T11:59:59Z'},{horizon:365}).normalized,null);
 assert.equal(modified({published_at:'2026-11-22T12:00:00Z'},{horizon:7}).normalized,1);
 const midnight=new Date('2026-11-28T23:30:00Z'),a=articles.map(x=>({...x,published_at:'2026-11-28T23:01:00Z'})),t=tags.map(x=>({...x,horizon:0,created_at:'2026-11-28T23:02:00Z'}));assert.equal(newsContribution('ALPHA',a,t,sources,midnight).normalized,1);
});
test('latest eligible tag selection is deterministic and ignores future replacement',()=>{
 const replacement={...tags[0],id:'new',created_at:'2026-11-29T11:00:00Z',sentiment:0};
 assert.equal(newsContribution('ALPHA',articles,[...tags,replacement],sources,now).normalized,.75);
 assert.equal(newsContribution('ALPHA',articles,[...tags,{...replacement,created_at:'2026-11-30T11:00:00Z'}],sources,now).normalized,1);
});
test('twenty-session traded value uses actual mean(close*volume), not current close times average',()=>{
 assert.equal(averageDailyValue20(stock.tradeDate,calendar,history),119000000);
 assert.equal(averageDailyValue20(stock.tradeDate,calendar,history.slice(1)),null);
 assert.equal(averageDailyValue20(stock.tradeDate,calendar.filter(d=>d.calendar_date!==prior[3].calendar_date),history),null);
 assert.equal(averageDailyValue20(stock.tradeDate,calendar,history.map((h,i)=>i===3?{...h,volume:null}:h)),null);
 assert.equal(averageDailyValue20(stock.tradeDate,calendar,history.map(h=>({...h,volume:0}))),0);
});
test('missing sessions are disclosed and a minimum of 15 observations is required',()=>{
 const gaps=history.filter((_,i)=>i!==5&&i!==8),s=computeSignal(stock,{...input(),history:gaps,fundamentals:[],articles:[],tags:[]});assert.equal(s.historyObservations,18);assert.ok(s.score!==null);assert.match(s.components[1].reason,/18 observed of 20/);assert.equal(s.momentumStartDate,prior[0].calendar_date);
 const short=computeSignal(stock,{...input(),history:history.slice(6)});assert.equal(short.score,null);assert.equal(short.levels,null);assert.equal(short.components[1].value,null);
 const badCalendar=computeSignal(stock,{...input(),calendar:calendar.filter(x=>x.calendar_date!==prior[5].calendar_date)});assert.equal(badCalendar.score,null);
});
test('stale, missing calendar, unsupported currency and future prices never create score/levels',()=>{
 for(const changed of [{stale:true},{tradeDate:'2026-12-01'},{currency:'USD'},{price:NaN},{price:0}]){const s=computeSignal({...stock,...changed},input());assert.equal(s.score,null);assert.equal(s.levels,null);assert.equal(s.avgDailyValue,null);}
 const s=computeSignal(stock,{...input(),calendar:[]});assert.equal(s.score,null);assert.equal(s.levels,null);
});
test('fundamentals are latest dated owner assertions; reject future, stale, unsafe and loss-maker data',()=>{
 assert.equal(latestFundamental('ALPHA',fundamentals,now).pe,5);
 assert.equal(latestFundamental('ALPHA',[{...fundamentals[0],dividend_yield:0}],now).dividendYield,0);
 for(const changed of [{pe:0},{pe:-1},{as_of:'2026-11-30'},{created_at:'2026-11-30T00:00:00Z'},{as_of:'2026-05-01'},{source_url:'javascript:alert(1)'},{currency:'USD'}])assert.equal(latestFundamental('ALPHA',[{...fundamentals[0],...changed}],now),null);
 const date=new Date('2026-11-29T00:00:00Z');date.setUTCDate(date.getUTCDate()-180);assert.ok(latestFundamental('ALPHA',[{...fundamentals[0],as_of:date.toISOString().slice(0,10)}],now));
 assert.equal(latestFundamental('ALPHA',[...fundamentals,{...fundamentals[0],id:'f2',pe:8,as_of:'2026-11-28'}],now).pe,8);
});
test('macro hypotheses remain inactive and no inferred ticker/sector input exists',()=>{
 assert.equal(MACRO_IMPACT_MAP.length,5);assert.ok(MACRO_IMPACT_MAP.every(x=>x.active===false));
 assert.equal(computeSignal(stock,{...input(),articles:[],tags:[]}).components[0].value,null);
});
test('house pause stops reference levels and ranking ties sort deterministically',()=>{
 const a=computeSignal(stock,input());assert.equal(computeSignal(stock,{...input(),houseRules:{...houseRules,pauseNewTrades:true}}).levels,null);
 const b={...a,symbol:'BETA'};assert.deepEqual(rankIdeas([b,a]).map(x=>x.symbol),['ALPHA','BETA']);
 assert.equal(safeEvidenceUrl('http://example.test'),null);assert.equal(safeEvidenceUrl('https://user:pass@example.test'),null);assert.equal(safeEvidenceUrl('https://example.test/ok'),'https://example.test/ok');
});
test('normalization clamps unfavorable and favorable extremes without changing maxima',()=>{
 const unfavorable=computeSignal({...stock,price:50,volume:0},{...input(),history:history.map(h=>({...h,close:100})),tags:tags.map(t=>({...t,tickers:[{symbol:'ALPHA',direction:'down'}]})),fundamentals:[{...fundamentals[0],pe:100,dividend_yield:0}]});
 assert.deepEqual(unfavorable.components.slice(0,4).map(c=>c.value),[0,0,0,0]);assert.equal(unfavorable.score,8);assert.equal(unfavorable.coverage,100);
 const favorable=computeSignal({...stock,price:1000,volume:100000000},input());assert.equal(favorable.score,100);assert.ok(favorable.components.every(c=>c.value<=c.max));
});
test('unsupported article market/currency never corroborates this NGX ticker',()=>{
 const a=[articles[0],{...articles[1],market:'US',currency:'USD'}];assert.equal(newsContribution('ALPHA',a,tags,sources,now).normalized,null);
});

test('configured thresholds apply to normalized available inputs without mandatory news',()=>{
 const noNews={...input(),articles:[],tags:[]};
 const incomplete=computeSignal({...stock,volume:100000},{...noNews,fundamentals:[],signalThresholds:{minScore:100,minCoverage:80}});assert.ok(incomplete.score<100);assert.equal(incomplete.levels,null);assert.equal(incomplete.coverage,100);assert.equal(incomplete.components[2].value,null);
 const missing=computeSignal(stock,{...noNews,history:history.slice(6),signalThresholds:{minScore:0,minCoverage:0}});assert.equal(missing.score,null);assert.equal(missing.levels,null);
});

test('a prior close stops qualifying when the next trading session is due',()=>{const days=[...calendar,{calendar_date:'2026-11-30',is_trading_day:true}];const before=computeSignal(stock,{...input(),calendar:days,now:new Date('2026-11-30T14:59:59Z')});assert.notEqual(before.score,null);const after=computeSignal(stock,{...input(),calendar:days,now:new Date('2026-11-30T15:00:00Z')});assert.equal(after.score,null);assert.equal(after.levels,null);assert.equal(rankIdeas([after]).length,0);});
