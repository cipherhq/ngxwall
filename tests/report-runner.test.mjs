import test from 'node:test';import assert from 'node:assert/strict';import {forecastFixture as fixture} from './helpers/forecast-fixture.mjs';

test('report job reserves before exactly one bounded strong-model call and never runs on request reads',async()=>{
 const{s,m}=fixture();assert.equal((await m.runForecastJob('scheduled')).status,'reported');const names=s.calls.map(x=>x.name);assert.deepEqual(names,['llm_expire_uncertain','forecast_reserve_grounded','provider','forecast_settle_checked_numeric']);assert.equal(s.calls[2].request.maxOutputTokens,6000);assert.equal(s.calls[2].request.model,'claude-sonnet-5-5');assert.equal(s.calls[3].args.p_reservation,'reservation');assert.equal(s.calls[2].request.user.includes('private'),false);
});
test('freezes the validated original source URL for database identity checks',async()=>{
 const {s,m,tables}=fixture();tables.news_articles[0].url='https://publisher.test:443/story';
 await m.runForecastJob();const source=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot.sources.find(x=>x.id==='news');
 assert.equal(source.url,'https://publisher.test:443/story');
});
test('missing model, uncertainty and dedup denial perform no paid call',async()=>{
 for(const mode of ['configured','paused','grant']){const{s,m}=fixture();s[mode]=mode==='configured'?false:mode==='paused'?true:null;await m.runForecastJob();assert.equal(s.calls.some(c=>c.name==='provider'),false);}
});
test('measured invalid output settles actual; untrusted usage settles only its full maximum without retry',async()=>{
 for(const mode of ['invalid','truncated','network']){const{s,m}=fixture();s[mode]=true;const result=await m.runForecastJob();assert.equal(result.status,mode==='network'?'unverified':'invalid');assert.equal(s.calls.filter(c=>c.name==='provider').length,1);if(['invalid','truncated'].includes(mode)){const settlement=s.calls.at(-1);assert.equal(settlement.name,'forecast_settle_checked_numeric');assert.equal(settlement.args.p_content,null);assert.equal(JSON.stringify(settlement).includes('RAW_INVALID_SECRET'),false);}else{assert.equal(s.alerts.length,0);assert.equal(s.calls.at(-1).name,'llm_settle_unverified_max');assert.equal(s.calls.at(-1).args.p_reason,'unknown');assert.doesNotMatch(JSON.stringify(s.calls.at(-1)),/secret|RAW_DATABASE_SECRET/);}}
});
test('manual report verifies owner before stored reads or budget admission',async()=>{const{s,m}=fixture();s.owner=false;await assert.rejects(m.runForecastJob('manual'),/denied/);assert.equal(s.calls.length,0);assert.equal(s.reads,0);});

test('report tag reads stay scoped and batched despite more than ten thousand historical tags',async()=>{
 const {s,m,tables}=fixture();const tag=tables.news_latest_tags[0],article=tables.news_articles[0];
 tables.news_latest_tags.push(...Array.from({length:10001},(_,i)=>({...tag,article_id:'historical-'+i})));
 for(let i=0;i<500;i++){tables.news_articles.push({...article,id:'recent-'+i});tables.news_latest_tags.push({...tag,article_id:'recent-'+i});}
 assert.equal((await m.runForecastJob()).status,'reported');assert.equal(s.tagQueries.length,3);assert.ok(s.tagQueries.every(q=>q.selectedIds.length<=200&&q.count<=200));assert.equal(s.tagQueries.reduce((sum,q)=>sum+q.count,0),501);assert.ok(s.tagQueries.every(q=>q.selectedIds.every(id=>!id.startsWith('historical-'))));assert.equal(s.alerts.length,0);
});
test('stored read and reservation failures emit redacted in-app job alerts without provider calls',async()=>{
 for(const mode of ['news_articles','news_latest_tags','reservation']){const{s,m}=fixture();if(mode==='reservation')s.reserveFailure=true;else s.readFailure=mode;assert.equal((await m.runForecastJob()).status,'unavailable');assert.equal(s.calls.some(c=>c.name==='provider'),false);assert.equal(s.alerts.length,1);assert.equal(s.alerts[0].kind,'job_failed');assert.doesNotMatch(JSON.stringify(s.alerts)+JSON.stringify(s.logs),/RAW_DATABASE_SECRET/);}
});
test('honest no-source, no-model and unchanged-input states emit no failure alert',async()=>{
 for(const mode of ['sources','configured','unchanged']){const{s,m,tables}=fixture();if(mode==='sources')tables.news_articles=[];else if(mode==='configured')s.configured=false;else{await m.runForecastJob();s.previous=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot;s.alerts=[];}await m.runForecastJob();assert.equal(s.alerts.length,0);}
});
test('job alert persistence failures retain a constant safe fallback log and unavailable result',async()=>{
 for(const failure of [true,'throw']){const{s,m}=fixture();s.readFailure='news_articles';s.alertFailure=failure;assert.equal((await m.runForecastJob()).status,'unavailable');assert.ok(s.logs.some(log=>log[0]==='Forecast job failure alert unavailable'));assert.doesNotMatch(JSON.stringify(s.logs),/RAW_(DATABASE|ALERT)_SECRET/);}
});

test('fenced JSON remains invalid and settles known usage once without repair or retrying the consumed fingerprint',async()=>{
 const {s,m}=fixture();s.fenced=true;
 assert.equal((await m.runForecastJob()).status,'invalid');
 const settlement=s.calls.find(call=>call.name==='forecast_settle_checked_numeric');assert.equal(settlement.args.p_content,null);assert.equal(settlement.args.p_input,100);assert.equal(settlement.args.p_output,100);assert.equal(settlement.args.p_request,'provider-id');
 const first=s.calls.find(call=>call.name==='forecast_reserve_grounded').args;
 s.grant=null;assert.equal((await m.runForecastJob()).status,'skipped');
 const attempts=s.calls.filter(call=>call.name==='forecast_reserve_grounded');assert.equal(attempts.length,2);assert.equal(attempts[1].args.p_fingerprint,first.p_fingerprint);assert.equal(attempts[1].args.p_version,first.p_version);assert.equal(s.calls.filter(call=>call.name==='provider').length,1);assert.equal(s.calls.filter(call=>call.name==='forecast_settle_checked_numeric').length,1);assert.equal(s.calls.some(call=>call.name==='llm_mark_uncertain'),false);assert.doesNotMatch(JSON.stringify(settlement)+JSON.stringify(s.logs)+JSON.stringify(s.alerts),/```/);
});

test('rejection classification is finite and never retains raw output while measured usage settles',async()=>{
 for(const mode of ['invalid','truncated','fenced']){const{s,m}=fixture();s[mode]=true;assert.equal((await m.runForecastJob()).status,'invalid');const settlement=s.calls.find(c=>c.name==='forecast_settle_checked_numeric');assert.equal(settlement.args.p_rejection,mode==='truncated'?'provider_shape':'json');assert.equal(settlement.args.p_content,null);assert.doesNotMatch(JSON.stringify(settlement),/RAW_|```/);}
 const{s,m}=fixture();assert.equal((await m.runForecastJob()).status,'reported');assert.equal(s.calls.find(c=>c.name==='forecast_settle_checked_numeric').args.p_rejection,null);assert.equal(s.calls.find(c=>c.name==='provider').request.outputSchema.type,'object');
});

test('failed conservative settlement falls back to durable safety pause without another provider call',async()=>{
 const {s,m}=fixture();s.network=true;s.maxSettleFailure=true;assert.equal((await m.runForecastJob()).status,'uncertain');assert.equal(s.calls.filter(c=>c.name==='provider').length,1);assert.equal(s.calls.filter(c=>c.name==='llm_settle_unverified_max').length,1);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');assert.doesNotMatch(JSON.stringify(s.logs)+JSON.stringify(s.alerts),/secret|RAW_DATABASE_SECRET/);
});

test('slow preflight budget prevents a paid reservation or dispatch before insufficient runtime',async()=>{
 const {s,m}=fixture();assert.equal((await m.runForecastJob('manual',Date.now()+47000)).status,'unavailable');assert.equal(s.calls.some(c=>c.name==='forecast_reserve_grounded'||c.name==='provider'||c.name==='llm_settle_unverified_max'),false);
});

test('complete measured usage with failed settlement keeps the independent safety pause and never max-settles',async()=>{
 for(const invalid of [false,true]){const {s,m}=fixture();s.settleFailure=true;s.invalid=invalid;assert.equal((await m.runForecastJob()).status,'uncertain');assert.equal(s.calls.filter(c=>c.name==='provider').length,1);assert.equal(s.calls.filter(c=>c.name==='forecast_settle_checked_numeric').length,1);assert.equal(s.calls.filter(c=>c.name==='llm_settle_unverified_max').length,0);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');assert.equal(s.calls.at(-1).args.p_reservation,'reservation');assert.equal(s.alerts.length,1);assert.doesNotMatch(JSON.stringify(s.logs)+JSON.stringify(s.alerts),/secret|RAW_DATABASE_SECRET|RAW_INVALID_SECRET/);}
});

test('forecast freezes top twenty scores and separately verified top movers',async()=>{
 const {s,m}=fixture();const signals=Array.from({length:25},(_,i)=>({symbol:`T${String(i).padStart(2,'0')}`,score:i,stale:false,fundamental:null,volume:100,checklist:[],evidence:[],levels:null,tradeDate:'2026-11-29',price:100,policyVersion:'test'}));
 const prices=signals.map((x,i)=>({symbol:x.symbol,price:100,tradeDate:x.tradeDate,stale:false,changePct:25-i,changePctSource:'official'}));
 s.signalResult={signals,unavailable:false,market:{enabled:true,prices},houseRevision:0};
 assert.equal((await m.runForecastJob()).status,'reported');const snapshot=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot;
 assert.equal(snapshot.signals.length,20);assert.equal(snapshot.movers.length,10);assert.ok(snapshot.signals.some(x=>x.symbol==='T24'));assert.ok(!snapshot.signals.some(x=>x.symbol==='T00'));assert.equal(snapshot.movers[0].symbol,'T00');assert.equal(snapshot.movers[0].changePct,25);
});

test('fresh qualifying price-only signal cites verified NGX evidence while missing financials stay visible',async()=>{
 const {s,m,tables}=fixture();tables.news_articles=[];
 const signal={symbol:'ALPHA',stale:false,score:78,components:[{name:'Momentum',value:37.5},{name:'Volume',value:7.5},{name:'Liquidity',value:1.5}],fundamental:null,volume:100,checklist:[{status:'pass'},{status:'pass'},{status:'unknown'},{status:'pass'},{status:'pass'}],evidence:[],levels:{entry:100,stop:90,target1:115,target2:130,rulesRevision:0},tradeDate:'2026-11-29',price:100,policyVersion:'test'};
 s.signalResult={signals:[signal],signalThresholds:{minScore:60,minCoverage:80},unavailable:false,market:{enabled:true,prices:[{symbol:'ALPHA',price:100,tradeDate:signal.tradeDate,stale:false,changePct:null}]}};
 await m.runForecastJob();const snapshot=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot;
 assert.deepEqual(Array.from(snapshot.signals[0].allowedActions),['buyNow']);assert.deepEqual(Array.from(snapshot.signals[0].evidence),['ngx-eod:2026-11-29']);assert.equal(snapshot.sources[0].sourceName,'Nigerian Exchange');assert.ok(snapshot.gaps.some(x=>x.includes('financial evidence')));
});

test('a low-scoring held stock can retain a verified sell-watch without a buy action',async()=>{
 const {s,m}=fixture();
 const signal={symbol:'ALPHA',stale:false,score:35,components:[{name:'Momentum',value:4},{name:'Volume',value:8},{name:'Liquidity',value:5}],fundamental:null,volume:100,checklist:[{status:'pass'},{status:'fail'},{status:'unknown'},{status:'pass'},{status:'pass'}],evidence:[],levels:null,tradeDate:'2026-11-29',price:100,policyVersion:'test'};
 s.positions=[{symbol:'ALPHA',action:'sellWatch',opportunityId:'synthetic',reason:'Code-observed exit context'}];s.signalResult={signals:[signal],signalThresholds:{minScore:60,minCoverage:80},unavailable:false,market:{enabled:true,prices:[{symbol:'ALPHA',price:100,tradeDate:signal.tradeDate,stale:false,changePct:null}]}};
 await m.runForecastJob();const row=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot.signals[0];assert.deepEqual(Array.from(row.allowedActions),['sellWatch']);assert.equal(row.positionContext[0].symbol,'ALPHA');
});
test('a fresh shared held position remains visible when buy scoring inputs are unavailable',async()=>{
 const {s,m}=fixture();
 const signal={symbol:'ALPHA',stale:false,score:null,components:[],fundamental:null,volume:0,checklist:[],evidence:[],levels:null,tradeDate:'2026-11-29',price:100,policyVersion:'test'};
 s.positions=[{symbol:'ALPHA',action:'sellWatch',opportunityId:'synthetic',reason:'Code-observed exit context'}];s.signalResult={signals:[signal],signalThresholds:{minScore:60,minCoverage:80},unavailable:false,market:{enabled:true,prices:[{symbol:'ALPHA',price:100,tradeDate:signal.tradeDate,stale:false,changePct:null}]}};
 await m.runForecastJob();const row=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot.signals[0];
 assert.equal(row.eligible,true);assert.equal(row.score,null);assert.equal(row.priceFacts,null);assert.deepEqual(Array.from(row.allowedActions),['sellWatch']);
 const prompt=JSON.parse(s.calls.find(c=>c.name==='provider').request.user);assert.deepEqual(Array.from(prompt.signals[0].allowedActions),['sellWatch']);assert.deepEqual(Array.from(prompt.signals[0].drivers),[]);
});

test('a holding retains sell-watch context when twenty higher-scoring stocks exist',async()=>{
 const {s,m}=fixture();
 const held={symbol:'HELD',stale:false,score:35,components:[{name:'Momentum',value:4},{name:'Volume',value:8},{name:'Liquidity',value:5}],fundamental:null,volume:100,checklist:[{status:'pass'},{status:'fail'},{status:'unknown'},{status:'pass'},{status:'pass'}],evidence:[],levels:null,tradeDate:'2026-11-29',price:100,policyVersion:'test'};
 const signals=[held,...Array.from({length:20},(_,i)=>({...held,symbol:`HIGH${String(i).padStart(2,'0')}`,score:90}))];
 s.positions=[{symbol:'HELD',action:'sellWatch',opportunityId:'synthetic',reason:'Code-observed exit context'}];
 s.signalResult={signals,signalThresholds:{minScore:60,minCoverage:80},unavailable:false,market:{enabled:true,prices:signals.map(x=>({symbol:x.symbol,price:100,tradeDate:x.tradeDate,stale:false,changePct:null}))}};
 await m.runForecastJob();const snapshot=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot;
 assert.equal(snapshot.signals.length,20);assert.deepEqual(Array.from(snapshot.signals.find(x=>x.symbol==='HELD').allowedActions),['sellWatch']);
});

test('bounded report identifies holdings omitted by its twenty-signal limit',async()=>{
 const {s,m}=fixture();const signals=Array.from({length:21},(_,i)=>({symbol:`H${String(i).padStart(2,'0')}`,score:i,stale:false,fundamental:null,volume:100,checklist:[],evidence:[],levels:null,tradeDate:'2026-11-29',price:100,policyVersion:'test'}));
 s.positions=signals.map(x=>({symbol:x.symbol,action:'hold',opportunityId:'synthetic',reason:'Code-observed exit context'}));s.signalResult={signals,unavailable:false,market:{enabled:true,prices:signals.map(x=>({symbol:x.symbol,price:100,tradeDate:x.tradeDate,stale:false,changePct:null}))}};
 await m.runForecastJob();const snapshot=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot;assert.equal(snapshot.signals.length,20);assert.ok(snapshot.gaps.includes('Some holdings are omitted from this bounded report.'));
});

test('stale and superseded quotes cannot enter the frozen forecast or mover context',async()=>{
 const {s,m}=fixture(),signal={symbol:'OLD',stale:true,score:null,fundamental:null,volume:0,checklist:[],evidence:[],levels:{entry:100,stop:90,target1:110,target2:120,rulesRevision:0},tradeDate:'2020-01-01',price:100,policyVersion:'fixture'};
 const signals=[signal,{...signal,symbol:'PREVIOUS',stale:false,tradeDate:'2026-11-28'},{...signal,symbol:'FRESH',stale:false,tradeDate:'2026-11-29'}],prices=signals.map(x=>({symbol:x.symbol,price:100,tradeDate:x.tradeDate,stale:x.stale,changePct:5,changePctSource:'official'}));s.signalResult={signals,unavailable:false,market:{enabled:true,prices}};
 assert.equal((await m.runForecastJob()).status,'reported');const snap=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot;for(const symbol of ['OLD','PREVIOUS']){const row=snap.signals.find(x=>x.symbol===symbol);assert.equal(row.price,null);assert.equal(row.levels,null);assert.equal(row.changePct,null);assert.equal(row.eligible,false);assert.equal(row.allowedActions.length,0);}assert.equal(snap.signals.find(x=>x.symbol==='FRESH').price,100);assert.deepEqual(Array.from(snap.movers,x=>x.symbol),['FRESH']);
});

test('input counting failure is recorded with bounded stage and never dispatches',async()=>{
 const {s,m}=fixture();s.countFailure=true;const result=await m.runForecastJob();assert.equal(result.status,'unavailable');assert.equal(s.calls.some(c=>c.name==='forecast_reserve_grounded'||c.name==='provider'),false);assert.equal(s.alerts.length,1);assert.match(s.alerts[0].detail,/stage=report_input_count/);assert.match(s.alerts[0].detail,/reason=unknown/);assert.doesNotMatch(JSON.stringify(s.alerts),/COUNT_RAW_SECRET/);
});

test('reservation failures persist a safe known category, stage and slot without raw error text',async()=>{
 for(const [error,expected] of [[{message:'Unverified frozen price'},'Unverified frozen price'],[{message:'RAW_DATABASE_SECRET',details:'RAW_DETAIL_SECRET'},'database_error']]){
  const {s,m}=fixture();s.reserveFailure=error;assert.equal((await m.runForecastJob()).status,'unavailable');assert.equal(s.calls.some(c=>c.name==='provider'),false);const detail=s.calls.find(c=>c.name==='forecast_record_status').args.p_reason;assert.match(detail,/stage=forecast_reserve_grounded; input=2026-11-29:weekly/);assert.ok(detail.includes('reason='+expected));assert.equal(s.alerts[0].detail,detail);assert.doesNotMatch(JSON.stringify(s.alerts)+detail,/RAW_/);
 }
});

test('corroborated news can lift a full signal above the configured threshold',async()=>{
 const {s,m,tables}=fixture();
 tables.news_articles.push({...tables.news_articles[0],id:'news-two',headline:'A second independent report',source_id:'publisher-two'});
 tables.news_latest_tags.push({...tables.news_latest_tags[0],article_id:'news-two'});tables.news_sources.push({id:'publisher-two',name:'Second publisher'});
 const newsInfo={clusterId:'cluster',sourceId:'publisher',publisher:'Publisher',publisherGroup:'group',sourceType:'news',sourcePolicyUpdatedAt:'2026-11-26T09:00:00Z',headline:'Issuer update',originalUrl:'https://publisher.test/story',publishedAt:'2026-11-27T09:00:00Z',independenceVerified:true,sentiment:1,confidence:1,impact:1,horizon:7};
 const signal={symbol:'ALPHA',stale:false,score:61,components:[{name:'Momentum',value:25},{name:'Volume',value:5},{name:'Liquidity',value:3},{name:'News sentiment',value:6}],fundamental:null,volume:100,checklist:[{status:'pass'},{status:'pass'},{status:'pass'},{status:'pass'},{status:'pass'}],evidence:[{...newsInfo,articleId:'news',tagId:'tag-one',taggedAt:'2026-11-28T10:00:00Z',direction:'up',eligible:true},{...newsInfo,sourceId:'publisher-two',publisherGroup:'group-two',articleId:'news-two',tagId:'tag-two',taggedAt:'2026-11-27T10:00:00Z',direction:'up',eligible:true}],levels:{entry:100,stop:90,target1:115,target2:130,rulesRevision:0},tradeDate:'2026-11-29',price:100,policyVersion:'signals-v3-test'};
 // The score may use corroborated evidence older than the 24-hour report feed.
 tables.news_articles=[];
 s.signalResult={signals:[signal],signalThresholds:{minScore:60,minCoverage:80},unavailable:false,market:{enabled:true,prices:[{symbol:'ALPHA',price:100,tradeDate:signal.tradeDate,stale:false,changePct:null}]}};
 await m.runForecastJob();const frozen=s.calls.find(c=>c.name==='forecast_reserve_grounded').args.p_snapshot,row=frozen.signals[0];
 assert.equal(row.score,61);assert.deepEqual(Array.from(row.allowedActions),['buyNow']);assert.deepEqual(Array.from(row.scoreNews,news=>news.tagId),['tag-one','tag-two']);assert.deepEqual(Array.from(row.scoreNews,news=>news.publisherGroup),['group','group-two']);assert.equal(frozen.sources.some(source=>source.id==='news'),false);
});
