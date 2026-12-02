import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PUBLISHER_MANIFEST,PUBLISHER_MANIFEST_VERSION,PUBLISHER_SPEC_VERSION,PUBLISHER_REVIEWER,canonicalPublisherFacts} from '../lib/news/publisher-manifest.mjs';
import {computeSignal,newsContribution,rankIdeas} from '../lib/signals/policy.mjs';

// Independent literal expectations pin the reviewed primary facts and byte order.
const expectedDigests={punch:'8a0d58302856b870fd7d8ef92c4fd7a7ac78f163f2e232106c995fbc5fe29c48',nairametrics:'5a57eb28ef19fccb29903449f8f77a55e2ce672e9847fb7996869c172d66e0cf'};
test('frozen governance evidence has canonical fact digests, not response-body or owner-assertion provenance',()=>{
 assert.equal(PUBLISHER_MANIFEST_VERSION,'data-readiness-publishers-v1');assert.equal(PUBLISHER_SPEC_VERSION,'data-readiness-A-v1');assert.deepEqual(PUBLISHER_REVIEWER,{role:'R2 Requirements Validator',identity:'/root/r2_data_spec'});
 assert.deepEqual(PUBLISHER_MANIFEST.map(e=>e.sourceId),['punch','nairametrics']);
 for(const entry of PUBLISHER_MANIFEST){
  const text=canonicalPublisherFacts(entry);assert.equal(createHash('sha256').update(text,'utf8').digest('hex'),expectedDigests[entry.sourceId]);
  assert.deepEqual(Object.keys(JSON.parse(text)),['version','sourceId','publisherGroup','evidence']);
  assert.equal(entry.publisherGroup,entry.sourceId);assert.ok(entry.evidence.every(e=>e.url.startsWith('https://')));assert.ok(Object.isFrozen(entry.evidence));
 }
});
const now=new Date('2026-11-30T20:00:00Z');
const sources=PUBLISHER_MANIFEST.map(e=>({id:e.sourceId,name:e.sourceId,publisher_group:e.publisherGroup,independence_verified:true,source_type:'news'}));
const articles=sources.map((s,i)=>({id:'article-'+i,cluster_id:'one-event',source_id:s.id,headline:'Synthetic issuer earnings release',url:'https://synthetic.test/'+i,published_at:'2026-11-30T18:00:00Z'}));
const tags=articles.map(a=>({id:'tag-'+a.id,article_id:a.id,created_at:'2026-11-30T18:01:00Z',sentiment:1,impact:5,horizon:7,confidence:1,tickers:[{symbol:'SYNTH',direction:'up'}]}));
const contribution=(a=articles,t=tags,s=sources)=>newsContribution('SYNTH',a,t,s,now);
test('publisher verification needs actual same-event independently tagged fresh ticker evidence',()=>{
 assert.equal(contribution(articles,tags,sources.map(s=>({...s,independence_verified:false}))).eligibleClusters,0);
 assert.equal(contribution().eligibleClusters,1);
 assert.equal(contribution([articles[0],{...articles[1],cluster_id:'other-event'}]).eligibleClusters,0);
 assert.equal(contribution(articles,[tags[0]]).eligibleClusters,0);
 assert.equal(contribution(articles,[tags[0],{...tags[1],tickers:[{symbol:'OTHER',direction:'up'}]}]).eligibleClusters,0);
 assert.equal(contribution([articles[0],{...articles[1],published_at:'2026-11-20T18:00:00Z'}]).eligibleClusters,0);
});
test('known common/syndicated origins sharing one group count once; no unknown-origin detector is asserted',()=>{
 assert.equal(contribution(articles,tags,sources.map(s=>({...s,publisher_group:'known-common-origin'}))).eligibleClusters,0);
 const duplicate={...articles[0],id:'duplicate'};const duplicateTag={...tags[0],id:'duplicate-tag',article_id:'duplicate'};
 const result=contribution([...articles,duplicate],[...tags,duplicateTag]);assert.equal(result.eligibleClusters,1);assert.equal(result.evidence.filter(e=>e.eligible).length,2);assert.equal(result.evidence.filter(e=>e.reason.startsWith('Duplicate publisher group')).length,1);
});
const calendar=[];for(let i=0;i<70;i++){const d=new Date('2026-09-23T12:00:00Z');d.setUTCDate(d.getUTCDate()+i);calendar.push({calendar_date:d.toISOString().slice(0,10),is_trading_day:![0,6].includes(d.getUTCDay())});}
const dates=calendar.filter(d=>d.calendar_date<'2026-11-30'&&d.is_trading_day).slice(-20);
const history=dates.map((d,i)=>({market:'NGX',currency:'NGN',symbol:'SYNTH',trade_date:d.calendar_date,close:i===0?100:120,volume:1000000}));
const stock={symbol:'SYNTH',name:'Synthetic only',sector:'Banking',market:'NGX',currency:'NGN',price:120,tradeDate:'2026-11-30',stale:false,volume:2000000};
const fundamentals=[{id:'synthetic-fact',market:'NGX',currency:'NGN',symbol:'SYNTH',pe:5,dividend_yield:10,as_of:'2026-11-30',source_url:'https://synthetic.test/fact',created_at:'2026-11-30T18:01:00Z'}];
const inputs={calendar,history,articles,tags,sources,fundamentals,houseRules:{stopPct:10,target1Pct:15,target2Pct:30,pauseNewTrades:false},now};
test('unchanged complete policy can score a genuine fixture but publisher repair cannot substitute missing inputs',()=>{
 const full=computeSignal(stock,inputs);assert.equal(full.score,100);assert.equal(full.coverage,100);assert.equal(rankIdeas([full]).length,1);
 for(const changed of [{history:history.slice(1)},{fundamentals:[]},{history:history.slice(1),fundamentals:[],articles:[],tags:[]}]){
  const signal=computeSignal(stock,{...inputs,...changed});assert.equal(signal.score,null);assert.equal(signal.levels,null);assert.equal(signal.price,120);assert.equal(signal.tradeDate,'2026-11-30');assert.equal(signal.stale,false);assert.deepEqual(rankIdeas([signal]),[]);
 }
 const noNews=computeSignal(stock,{...inputs,articles:[],tags:[]});assert.equal(noNews.score,90);assert.equal(noNews.coverage,100);assert.equal(rankIdeas([noNews]).length,1);
 const missing=computeSignal(stock,{...inputs,history:[],fundamentals:[],articles:[],tags:[]});assert.match(missing.reasons.join(' '),/Two independent sources/);assert.match(missing.reasons.join(' '),/20-session closing history/);assert.equal(missing.components.find(component=>component.name==='Fundamentals').reason,'Coherent fresh P/E and complete dividend yield are needed.');assert.ok(missing.reasons.includes('Coherent fresh P/E and complete dividend yield are needed.'));
});
