import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';import * as llm from '../lib/llm/policy.mjs';import * as report from '../lib/reports/policy.mjs';import {fetchCompletePages} from '../lib/market/pagination.mjs';
function fixture(){
 const s={calls:[],configured:true,paused:false,grant:'reservation',invalid:false,fenced:false,network:false,truncated:false,owner:true,previous:null,settleFailure:false,maxSettleFailure:false,reads:0,readFailure:null,reserveFailure:false,alertFailure:false,alerts:[],logs:[],tagQueries:[]};
 const tables={strategy_rule_versions:[],market_calendar:[],news_articles:[{id:'news',headline:'Oil supply remains uncertain',url:'https://publisher.test/story',source_id:'publisher',published_at:'2026-11-29T12:00:00Z'}],news_latest_tags:[{article_id:'news',impact:4,summary:'Supply remains uncertain.',created_at:'2026-11-29T12:00:00Z'}],news_sources:[{id:'publisher',name:'Publisher'}]};
 const content={headline:{text:'Oil supply remains a research risk.',evidence:['news']},...Object.fromEntries(report.SECTIONS.map(k=>[k,[]]))};
 const db={from(table){s.reads++;const q={};let selectedIds=null,start=0,end=Infinity;for(const k of ['select','eq','is','gte','lte','order','limit'])q[k]=()=>q;q.in=(_column,ids)=>{selectedIds=ids;return q};q.range=(a,b)=>{start=a;end=b;return q};q.then=(resolve,reject)=>{
 let rows=table==='forecast_reports'?(s.previous?[{snapshot:s.previous}]:[]):tables[table];if(selectedIds)rows=rows.filter(row=>selectedIds.includes(row.article_id));if(table==='news_latest_tags')s.tagQueries.push({selectedIds,count:rows.length});
 return Promise.resolve({data:s.readFailure===table?null:rows.slice(start,end+1),count:rows.length,error:s.readFailure===table?Error('RAW_DATABASE_SECRET'):null}).then(resolve,reject);
 };return q;},async rpc(name,args){s.calls.push({name,args});return{data:name==='llm_expire_uncertain'?s.paused:name==='forecast_reserve'?s.grant:name==='forecast_settle_checked'?args.p_content!==null:null,error:name==='forecast_settle_checked'&&s.settleFailure||name==='forecast_reserve'&&s.reserveFailure||name==='llm_settle_unverified_max'&&s.maxSettleFailure?Error('RAW_DATABASE_SECRET'):null}}};
 const provider={async tag(request){s.calls.push({name:'provider',request});if(s.network)throw Error('secret');return{text:s.truncated?null:s.invalid?'RAW_INVALID_SECRET':s.fenced?'```json\n'+JSON.stringify(content)+'\n```':JSON.stringify(content),input:100,output:s.truncated?6000:100,cached:0,requestId:'provider-id'}}};
 const deps={'server-only':{},'@/lib/auth/session':{requireOwner:async()=>{if(!s.owner)throw Error('denied')}},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/alerts':{emitAlert:async alert=>{s.alerts.push(alert);if(s.alertFailure==='throw')throw Error('RAW_ALERT_SECRET');return !s.alertFailure;}},'@/lib/signals/queries':{readSignalsForJob:async()=>({signals:[],unavailable:false,market:{enabled:true,prices:[]},houseRevision:0})},'@/lib/paper/report-input':{readSharedReportPositionsForJob:async()=>[]},'@/lib/market/pagination.mjs':{fetchCompletePages},'@/lib/signals/policy.mjs':{safeEvidenceUrl:x=>x},'@/lib/market/validation.mjs':{watDate:()=> '2026-11-29'},'@/lib/llm/policy.mjs':{...llm,reportConfig:()=>s.configured?{provider:'anthropic',model:'claude-sonnet-5-5',key:'fake',price:llm.pricing('anthropic','claude-sonnet-5-5',new Date('2026-11-29T12:00:00Z'))}:null},'@/lib/llm/providers':{openaiProvider:provider,anthropicProvider:provider,providerFailureReason:()=> 'unknown'},'./policy.mjs':report};
 const src=readFileSync(new URL('../lib/reports/runner.ts',import.meta.url),'utf8'),js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};class FixedDate extends Date{constructor(...args){super(...(args.length?args:['2026-11-29T20:00:00Z']));}}runInNewContext(`(function(exports,require){${js}\n})`,{Date:FixedDate,console:{error(...args){s.logs.push(args)}},process:{env:{}},Set,Map,Math})(exports,n=>{if(!(n in deps))throw Error('Missing '+n);return deps[n]});return{s,m:exports,tables};
}
test('report job reserves before exactly one bounded strong-model call and never runs on request reads',async()=>{
 const{s,m}=fixture();assert.equal((await m.runForecastJob('scheduled')).status,'reported');const names=s.calls.map(x=>x.name);assert.deepEqual(names,['llm_expire_uncertain','forecast_reserve','provider','forecast_settle_checked']);assert.equal(s.calls[2].request.maxOutputTokens,6000);assert.equal(s.calls[2].request.model,'claude-sonnet-5-5');assert.equal(s.calls[3].args.p_reservation,'reservation');assert.equal(s.calls[2].request.user.includes('private'),false);
});
test('missing model, uncertainty, dedup denial and unchanged snapshot perform no paid call',async()=>{
 for(const mode of ['configured','paused','grant','previous']){const{s,m}=fixture();if(mode==='previous'){await m.runForecastJob();s.previous=s.calls.find(c=>c.name==='forecast_reserve').args.p_snapshot;s.calls=[];}else s[mode]=mode==='configured'?false:mode==='paused'?true:null;await m.runForecastJob();assert.equal(s.calls.some(c=>c.name==='provider'),false);}
});
test('measured invalid output settles actual; untrusted usage settles only its full maximum without retry',async()=>{
 for(const mode of ['invalid','truncated','network']){const{s,m}=fixture();s[mode]=true;const result=await m.runForecastJob();assert.equal(result.status,mode==='network'?'unverified':'invalid');assert.equal(s.calls.filter(c=>c.name==='provider').length,1);if(['invalid','truncated'].includes(mode)){const settlement=s.calls.at(-1);assert.equal(settlement.name,'forecast_settle_checked');assert.equal(settlement.args.p_content,null);assert.equal(JSON.stringify(settlement).includes('RAW_INVALID_SECRET'),false);}else{assert.equal(s.alerts.length,0);assert.equal(s.calls.at(-1).name,'llm_settle_unverified_max');assert.equal(s.calls.at(-1).args.p_reason,'unknown');assert.doesNotMatch(JSON.stringify(s.calls.at(-1)),/secret|RAW_DATABASE_SECRET/);}}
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
 for(const mode of ['sources','configured','unchanged']){const{s,m,tables}=fixture();if(mode==='sources')tables.news_articles=[];else if(mode==='configured')s.configured=false;else{await m.runForecastJob();s.previous=s.calls.find(c=>c.name==='forecast_reserve').args.p_snapshot;s.alerts=[];}await m.runForecastJob();assert.equal(s.alerts.length,0);}
});
test('job alert persistence failures retain a constant safe fallback log and unavailable result',async()=>{
 for(const failure of [true,'throw']){const{s,m}=fixture();s.readFailure='news_articles';s.alertFailure=failure;assert.equal((await m.runForecastJob()).status,'unavailable');assert.ok(s.logs.some(log=>log[0]==='Forecast job failure alert unavailable'));assert.doesNotMatch(JSON.stringify(s.logs),/RAW_(DATABASE|ALERT)_SECRET/);}
});

test('fenced JSON remains invalid and settles known usage once without repair or retrying the consumed fingerprint',async()=>{
 const {s,m}=fixture();s.fenced=true;
 assert.equal((await m.runForecastJob()).status,'invalid');
 const settlement=s.calls.find(call=>call.name==='forecast_settle_checked');assert.equal(settlement.args.p_content,null);assert.equal(settlement.args.p_input,100);assert.equal(settlement.args.p_output,100);assert.equal(settlement.args.p_request,'provider-id');
 const first=s.calls.find(call=>call.name==='forecast_reserve').args;
 s.grant=null;assert.equal((await m.runForecastJob()).status,'skipped');
 const attempts=s.calls.filter(call=>call.name==='forecast_reserve');assert.equal(attempts.length,2);assert.equal(attempts[1].args.p_fingerprint,first.p_fingerprint);assert.equal(attempts[1].args.p_version,first.p_version);assert.equal(s.calls.filter(call=>call.name==='provider').length,1);assert.equal(s.calls.filter(call=>call.name==='forecast_settle_checked').length,1);assert.equal(s.calls.some(call=>call.name==='llm_mark_uncertain'),false);assert.doesNotMatch(JSON.stringify(settlement)+JSON.stringify(s.logs)+JSON.stringify(s.alerts),/```/);
});

test('rejection classification is finite and never retains raw output while measured usage settles',async()=>{
 for(const mode of ['invalid','truncated','fenced']){const{s,m}=fixture();s[mode]=true;assert.equal((await m.runForecastJob()).status,'invalid');const settlement=s.calls.find(c=>c.name==='forecast_settle_checked');assert.equal(settlement.args.p_rejection,mode==='truncated'?'provider_shape':'json');assert.equal(settlement.args.p_content,null);assert.doesNotMatch(JSON.stringify(settlement),/RAW_|```/);}
 const{s,m}=fixture();assert.equal((await m.runForecastJob()).status,'reported');assert.equal(s.calls.find(c=>c.name==='forecast_settle_checked').args.p_rejection,null);assert.equal(s.calls.find(c=>c.name==='provider').request.outputSchema.type,'object');
});

test('failed conservative settlement falls back to durable safety pause without another provider call',async()=>{
 const {s,m}=fixture();s.network=true;s.maxSettleFailure=true;assert.equal((await m.runForecastJob()).status,'uncertain');assert.equal(s.calls.filter(c=>c.name==='provider').length,1);assert.equal(s.calls.filter(c=>c.name==='llm_settle_unverified_max').length,1);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');assert.doesNotMatch(JSON.stringify(s.logs)+JSON.stringify(s.alerts),/secret|RAW_DATABASE_SECRET/);
});

test('slow preflight budget prevents a paid reservation or dispatch before insufficient runtime',async()=>{
 const {s,m}=fixture();assert.equal((await m.runForecastJob('manual',Date.now()+47000)).status,'unavailable');assert.equal(s.calls.some(c=>c.name==='forecast_reserve'||c.name==='provider'||c.name==='llm_settle_unverified_max'),false);
});

test('complete measured usage with failed settlement keeps the independent safety pause and never max-settles',async()=>{
 for(const invalid of [false,true]){const {s,m}=fixture();s.settleFailure=true;s.invalid=invalid;assert.equal((await m.runForecastJob()).status,'uncertain');assert.equal(s.calls.filter(c=>c.name==='provider').length,1);assert.equal(s.calls.filter(c=>c.name==='forecast_settle_checked').length,1);assert.equal(s.calls.filter(c=>c.name==='llm_settle_unverified_max').length,0);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');assert.equal(s.calls.at(-1).args.p_reservation,'reservation');assert.equal(s.alerts.length,1);assert.doesNotMatch(JSON.stringify(s.logs)+JSON.stringify(s.alerts),/secret|RAW_DATABASE_SECRET|RAW_INVALID_SECRET/);}
});
