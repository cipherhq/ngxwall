import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';import * as policy from '../lib/llm/policy.mjs';import * as tickerMatch from '../lib/llm/ticker-match.mjs';import{freezeCurrentReference}from'../lib/llm/current-reference.mjs';
function load(path,deps,globals={}){const src=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{console,Date,Intl,Number,BigInt,Set,crypto:{randomUUID:()=> 'stable-id'},process:{env:{}},...globals})(exports,n=>{if(!(n in deps))throw Error('Missing '+n);return deps[n]});return exports;}
function fixture(){
 const s={configured:true,paused:false,grant:'reservation',calls:[],providerCalls:0,providerFail:false,usageInvalid:false,invalidTag:false,truncated:false,settleError:false,settleThrow:false,maxError:false,logs:[],clock:Date.now(),selectionIndex:0};
 const tag={article_id:'article',summary:'Headline evidence only.',why:'Headline evidence.',tickers:[],sectors:[],event_type:'other',sentiment:0,impact:1,horizon:1,confidence:.2};
 const db={async rpc(name,args){s.calls.push({name,args});s.clock+=s.advanceOn?.[name]??0;if(name==='llm_expire_uncertain')return{data:s.paused,error:null};if(name==='news_tag_current_reference'){const rows=s.instruments??[{symbol:'ALPHA',name:'Alpha PLC'}];return{data:s.reference??{as_of:'2026-11-27',source_url:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2027-11-2026.pdf',body_sha256:'a'.repeat(64),fingerprint:'b'.repeat(64),row_count:rows.length,instruments:rows},error:null};}if(name==='news_quality_pending_article'){const a=s.articles?s.articles[s.selectionIndex++]:s.article; s.selected=a;return{data:s.articles?(a?[a]:[]):[s.article??{id:'article',headline:'A headline',excerpt:'Bounded feed context',source_name:'Publisher',source_type:'news',published_at:'2026-11-29T11:00:00Z',context_id:'context-id'}],error:null};}if(name==='llm_reserve_quality_deadline')return{data:s.grant,error:s.grantReferenceError?{code:'PXR01',message:'raw issuer secret'}:null};if(name==='llm_settle_unverified_max')return{data:true,error:s.maxError?Error('db'):null};if(name==='llm_settle'){if(s.settleThrow)throw Error('RAW_DATABASE_SECRET');return{data:s.settleNull?null:s.settleUnexpected?'unknown':args.p_tag!==null,error:s.settleError?Error('RAW_DATABASE_SECRET'):null}};return{data:null,error:null}}};
 const provider={async tag(request){s.request=request;s.providerCalls++;s.clock+=s.providerAdvance??0;if(s.providerWait)await s.providerWait;if(s.providerFail)throw Error('secret');if(s.mutateRegistry)s.mutateRegistry();return {text:s.truncated?null:s.invalidTag?'not json':JSON.stringify({...tag,article_id:s.selected?.id??'article',tickers:s.outputTickers??tag.tickers}),input:s.usageInvalid?1047577:100,output:s.truncated?1600:100,cached:0,requestId:'provider-id'}}};
 const m=load('lib/news/tagging.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/llm/policy.mjs':{...policy,validateTag:(...args)=>{s.clock+=s.validationAdvance??0;return policy.validateTag(...args);},config:()=>s.configured?{provider:'openai',model:'gpt-4.1-mini-2025-04-14',key:'mock',price:{input:400000,output:1600000,cached:100000,maxInput:1047576}}:null},'@/lib/llm/providers':{openaiProvider:provider,anthropicProvider:provider,providerFailureReason:()=>'unknown'},'@/lib/llm/current-reference.mjs':{freezeCurrentReference},'@/lib/llm/ticker-match.mjs':tickerMatch,'@/lib/alerts':{emitAlert:async(event)=>{s.alerts??=[];s.alerts.push(event);return !s.alertFailure;},recordTagReferenceReadiness:async(reason,reference)=>{s.readiness??=[];s.readiness.push({reason,reference});return true;}}},{Date:class extends Date{static now(){return s.clock;}},console:{error:(...args)=>s.logs.push(args)}});return{s,m};
}
test('no configuration, financial pause or denied reservation causes a provider call',async()=>{
 for(const mode of ['configured','paused','grant']){const{s,m}=fixture();s[mode]=mode==='configured'?false:mode==='paused'?true:null;assert.equal((await m.runPendingNewsTags()).status,'paused');assert.equal(s.providerCalls,0);if(mode==='configured')assert.equal(s.calls.length,0);}
});
test('reserve precedes exactly one model call and valid measured output settles with original reservation',async()=>{
 const{s,m}=fixture();assert.equal((await m.runPendingNewsTags()).status,'tagged');assert.equal(s.providerCalls,1);const names=s.calls.map(x=>x.name);assert.deepEqual(names,['llm_expire_uncertain','news_quality_pending_article','news_tag_current_reference','llm_reserve_quality_deadline','llm_settle']);const settlement=s.calls.at(-1).args;assert.equal(settlement.p_reservation,'reservation');assert.equal(settlement.p_request,'provider-id');assert.equal(settlement.p_input,100);assert.equal(settlement.p_tag.article_id,'article');
});
test('invalid model JSON never persists, but measurable billing is settled',async()=>{
 const{s,m}=fixture();s.invalidTag=true;assert.equal((await m.runPendingNewsTags()).status,'invalid');assert.equal(s.calls.at(-1).args.p_tag,null);assert.equal(s.calls.at(-1).name,'llm_settle');assert.match(s.alerts[0].detail,/invalid_json; article article/);assert.doesNotMatch(s.alerts[0].detail,/not json/);
});
test('diagnostic failure after settlement does not reopen billing',async()=>{const{s,m}=fixture();s.invalidTag=true;s.alertFailure=true;assert.equal((await m.runPendingNewsTags()).status,'unavailable');assert.equal(s.calls.at(-1).name,'llm_settle');assert.equal(s.calls.some(c=>c.name==='llm_mark_uncertain'),false);});
test('network and unknown usage charge the frozen maximum once without retry',async()=>{
 for(const mode of ['providerFail','usageInvalid']){const{s,m}=fixture();s[mode]=true;assert.equal((await m.runPendingNewsTags()).status,'unverified_max');assert.equal(s.providerCalls,1);assert.equal(s.calls.at(-1).name,'llm_settle_unverified_max');assert.equal(s.calls.at(-1).args.p_reservation,'reservation');assert.equal(s.calls.at(-1).args.p_reason,'unknown');assert.equal(s.calls.some(c=>c.name==='llm_mark_uncertain'),false);}
});
test('measured usage with failed database settlement pauses accounting without converting it to unknown maximum',async()=>{
 for(const mode of ['settleError','settleThrow']){const{s,m}=fixture();s[mode]=true;assert.equal((await m.runPendingNewsTags()).status,'uncertain');assert.equal(s.providerCalls,1);assert.equal(s.calls.filter(c=>c.name==='llm_settle').length,1);assert.equal(s.calls.some(c=>c.name==='llm_settle_unverified_max'),false);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');assert.equal(s.calls.at(-1).args.p_reservation,'reservation');assert.doesNotMatch(JSON.stringify(s.logs),/RAW_DATABASE_SECRET|provider-id|Headline evidence/);}
});
test('unavailable conservative accounting preserves the durable uncertainty fence',async()=>{const{s,m}=fixture();s.providerFail=true;s.maxError=true;assert.equal((await m.runPendingNewsTags()).status,'uncertain');assert.equal(s.providerCalls,1);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');});
test('budget admin derives actual owner, parses money exactly and refuses caller-controlled identities',async()=>{
 const calls=[];let owner=false;const m=load('lib/llm/admin.ts',{'server-only':{},'@/lib/auth/session':{requireOwner:async()=>{if(!owner)throw Error('denied');return{id:'actual-owner'}}},'@/lib/auth/supabase':{adminClient:()=>({rpc:async(n,a)=>{calls.push({n,a});return{error:null}}})}});
 assert.equal(m.parseCapMicro('3.000001'),3000001);assert.equal(m.parseCapMicro('0'),0);for(const x of ['-1','1e3','NaN','1000.000001','3.0000001'])assert.throws(()=>m.parseCapMicro(x));
 await assert.rejects(m.setDailyCap('3'),/denied/);assert.equal(calls.length,0);owner=true;await m.setDailyCap('3.25');assert.equal(calls[0].a.p_owner,'actual-owner');assert.equal(calls[0].a.p_cap_micro,3250000);
 await assert.rejects(m.reconcileUsage({reservation:'bad',input:'1',output:'1',cached:'0',request:'provider'}));await assert.rejects(m.recoverUnverifiedMaximum('bad'));await m.recoverUnverifiedMaximum('10000000-0000-4000-8000-000000000001');assert.equal(calls.at(-1).n,'llm_owner_recover_unverified_max');assert.deepEqual(Object.keys(calls.at(-1).a).sort(),['p_owner','p_reason','p_reservation']);assert.equal(calls.at(-1).a.p_owner,'actual-owner');
});

test('measured output-limit response settles actual cost without publishing or global uncertainty',async()=>{
 const{s,m}=fixture();s.truncated=true;
 assert.equal((await m.runPendingNewsTags()).status,'invalid');assert.equal(s.providerCalls,1);
 const settlement=s.calls.at(-1);assert.equal(settlement.name,'llm_settle');assert.equal(settlement.args.p_tag,null);assert.equal(settlement.args.p_output,1600);assert.equal(settlement.args.p_input,100);
 assert.equal(s.calls.some(call=>call.name==='llm_mark_uncertain'),false);
});


test('tagger supplies bounded context and company reference, pins the same context at admission',async()=>{
 const{s,m}=fixture();assert.equal((await m.runPendingNewsTags()).status,'tagged');
 const prompt=JSON.parse(s.request.user);assert.equal(prompt.excerpt,'Bounded feed context');assert.equal(prompt.source.name,'Publisher');assert.equal(prompt.published_at,'2026-11-29T11:00:00Z');assert.equal(prompt.known_companies[0].name,'Alpha PLC');assert.equal(prompt.known_sectors.length,11);
 const reserve=s.calls.find(c=>c.name==='llm_reserve_quality_deadline');assert.equal(reserve.args.p_context_id,'context-id');assert.equal(reserve.args.p_policy_version,'rss-context-v2');assert.equal(reserve.args.p_version,policy.PRICING_VERSION);assert.equal(s.providerCalls,1);
});
test('unavailable evidence or oversized complete reference fails before reservation/provider',async()=>{
 for(const mode of ['context','reference']){
  const{s,m}=fixture();if(mode==='context')s.article={id:'article',headline:'Headline',excerpt:'x'.repeat(501),source_name:'Publisher',source_type:'news',published_at:'2026-11-29T11:00:00Z'};
  else s.instruments=Array.from({length:2000},(_,i)=>({symbol:`T${i}`,name:`Company ${i} ${'X'.repeat(140)}`}));
  assert.equal((await m.runPendingNewsTags()).status,'unavailable');assert.equal(s.providerCalls,0);assert.equal(s.calls.some(c=>c.name==='llm_reserve_quality_deadline'),false);
 }
});

test('full current-session list is frozen for prompt output and admission while historical ambiguity remains rejected',async()=>{
 const{s,m}=fixture();s.instruments=[{symbol:'NEWBANK',name:'Synthetic Shared Bank PLC'}];assert.equal((await m.runPendingNewsTags()).status,'tagged');const p=JSON.parse(s.request.user),reserve=s.calls.find(c=>c.name==='llm_reserve_quality_deadline');assert.deepEqual(p.known_symbols,['NEWBANK']);assert.equal(reserve.args.p_reference.instruments.length,1);assert.equal(p.reference_provenance.fingerprint,reserve.args.p_reference.fingerprint);
 const bad=fixture();bad.s.instruments=[{symbol:'A',name:'Shared Name PLC'},{symbol:'B',name:'Shared Name PLC'}];assert.equal((await bad.m.runPendingNewsTags()).status,'unavailable');assert.equal(bad.s.providerCalls,0);assert.equal(bad.s.calls.some(c=>c.name==='llm_reserve_quality_deadline'),false);assert.equal(bad.s.readiness.at(-1).reason,'reference_ambiguous');assert.doesNotMatch(JSON.stringify(bad.s.logs),/Shared Name/);
});

test('changed admission reference is visible without calling provider or clearing unrelated safety state',async()=>{
 const{s,m}=fixture();s.grantReferenceError=true;assert.equal((await m.runPendingNewsTags()).status,'unavailable');assert.equal(s.providerCalls,0);assert.equal(s.readiness.at(-1).reason,'reference_changed');assert.equal(s.calls.some(c=>c.name==='llm_settle'||c.name==='llm_mark_uncertain'),false);assert.doesNotMatch(JSON.stringify(s.logs),/raw issuer secret/);
});
test('registry change after admission cannot add a historical/new ticker to frozen output validation',async()=>{
 const{s,m}=fixture();s.instruments=[{symbol:'CURRENT',name:'Current Bank PLC'}];s.mutateRegistry=()=>s.instruments.push({symbol:'HISTORIC',name:'Historical Bank PLC'});s.outputTickers=[{symbol:'HISTORIC',direction:'up'}];assert.equal((await m.runPendingNewsTags()).status,'invalid');assert.equal(s.providerCalls,1);assert.equal(s.calls.at(-1).args.p_tag,null);assert.equal(s.calls.find(c=>c.name==='llm_reserve_quality_deadline').args.p_reference.instruments.length,1);assert.deepEqual(JSON.parse(s.request.user).known_symbols,['CURRENT']);
});

const batchArticles=()=>Array.from({length:6},(_,i)=>({id:`article-${i}`,headline:'Synthetic headline',excerpt:'Bounded feed context',source_name:'Publisher',source_type:'news',published_at:'2026-11-29T11:00:00Z',context_id:null}));
test('scheduled batch admits exactly five sequential distinct operations, same deadline and no sixth selector',async()=>{
 const{s,m}=fixture();s.articles=batchArticles();const deadline=s.clock+55_000,r=await m.runScheduledNewsTags(deadline);
 assert.deepEqual(JSON.parse(JSON.stringify(r)),{considered:5,admitted:5,dispatched:5,tagged:5,invalid:0,unverified:0,uncertain:0,stopReason:'limit'});assert.equal(s.selectionIndex,5);assert.equal(s.providerCalls,5);assert.equal(s.calls.filter(x=>x.name==='llm_settle').length,5);for(const c of s.calls.filter(x=>x.name==='llm_reserve_quality_deadline'))assert.equal(Date.parse(c.args.p_deadline),deadline);assert.equal(s.request.deadlineAt,deadline-5000);
 const names=s.calls.map(c=>c.name);for(let i=0;i<5;i++)assert.deepEqual(names.slice(i*5,i*5+5),['llm_expire_uncertain','news_quality_pending_article','news_tag_current_reference','llm_reserve_quality_deadline','llm_settle']);
});
test('deadline rejects invalid/extended/past or below38s before callbacks, exact38s eligible and slow preflight cannot reserve',async()=>{
 for(const delta of[NaN,Infinity,-1,55001,37999]){const{s,m}=fixture(),r=await m.runScheduledNewsTags(s.clock+delta);assert.equal(r.stopReason,'deadline');assert.equal(s.calls.length,0);}
 const exact=fixture();assert.equal((await exact.m.runPendingNewsTags(exact.s.clock+38000)).status,'tagged');
 const slow=fixture();slow.s.advanceOn={news_tag_current_reference:17001};assert.equal((await slow.m.runPendingNewsTags(slow.s.clock+55000)).status,'deadline');assert.equal(slow.s.providerCalls,0);assert.equal(slow.s.calls.some(c=>c.name==='llm_reserve_quality_deadline'),false);
 const thirty=fixture();thirty.s.articles=batchArticles();thirty.s.providerAdvance=30000;const r=await thirty.m.runScheduledNewsTags(thirty.s.clock+55000);assert.equal(r.stopReason,'deadline');assert.equal(r.considered,1);assert.equal(thirty.s.selectionIndex,1);assert.equal(thirty.s.providerCalls,1);
});
test('late grant cannot dispatch and consumes conservative maximum or uncertainty once; no next operation',async()=>{
 for(const maxError of[false,true]){const{s,m}=fixture();s.articles=batchArticles();s.advanceOn={llm_reserve_quality_deadline:20001};s.maxError=maxError;const r=await m.runScheduledNewsTags(s.clock+55000);assert.equal(r.admitted,1);assert.equal(r.dispatched,0);assert.equal(s.providerCalls,0);assert.equal(r.stopReason,maxError?'uncertain':'unverified_max');assert.equal(s.calls.filter(c=>c.name==='llm_settle_unverified_max').length,1);assert.equal(s.calls.find(c=>c.name==='llm_settle_unverified_max').args.p_reason,'timeout');assert.equal(s.calls.some(c=>c.name==='llm_mark_uncertain'),maxError);assert.equal(s.selectionIndex,1);assert.match(JSON.stringify(s.logs),/pre_dispatch_deadline/);}
 const exact=fixture();exact.s.advanceOn={llm_reserve_quality_deadline:20000};assert.equal((await exact.m.runPendingNewsTags(exact.s.clock+55000)).status,'tagged');assert.equal(exact.s.providerCalls,1);
});
test('ignored abort late response settles trusted actual with null tag, missing usage maximum; never follows with another callback',async()=>{
 for(const usageInvalid of[false,true])for(const offset of[0,1000]){const{s,m}=fixture();s.articles=batchArticles();s.usageInvalid=usageInvalid;let resolve;s.providerWait=new Promise(r=>resolve=r);const d=s.clock+55000,p=m.runScheduledNewsTags(d);while(s.providerCalls===0)await Promise.resolve();assert.equal(s.selectionIndex,1);assert.equal(s.calls.some(c=>c.name==='llm_settle'),false);s.clock=d-5000+offset;resolve();const result=await p;assert.equal(result.stopReason,usageInvalid?'unverified_max':'deadline');assert.equal(s.providerCalls,1);assert.equal(s.selectionIndex,1);if(!usageInvalid){const c=s.calls.find(c=>c.name==='llm_settle');assert.equal(c.args.p_tag,null);assert.equal(c.args.p_input,100);assert.equal(c.args.p_request,'provider-id');assert.equal(s.calls.some(c=>c.name==='llm_settle_unverified_max'),false);}const count=s.calls.length;await Promise.resolve();await Promise.resolve();assert.equal(s.calls.length,count);}
});
test('validation crossing acceptance cutoff and settlement crossing job deadline cannot launch another operation',async()=>{
 const late=fixture();late.s.articles=batchArticles();late.s.providerAdvance=49999;late.s.validationAdvance=1;const r=await late.m.runScheduledNewsTags(late.s.clock+55000);assert.equal(r.stopReason,'deadline');assert.equal(late.s.calls.find(c=>c.name==='llm_settle').args.p_tag,null);assert.equal(late.s.providerCalls,1);
 const settle=fixture();settle.s.articles=batchArticles();settle.s.advanceOn={llm_settle:55001};const s=await settle.m.runScheduledNewsTags(settle.s.clock+55000);assert.equal(s.stopReason,'deadline');assert.equal(s.tagged,1);assert.equal(settle.s.selectionIndex,1);assert.equal(settle.s.providerCalls,1);
});
test('measured invalid may advance; repeated identity, idle, denied, unsafe, unknown and thrown operation stop without skips',async()=>{
 const invalid=fixture();invalid.s.articles=batchArticles();invalid.s.invalidTag=true;const r=await invalid.m.runScheduledNewsTags(invalid.s.clock+55000);assert.equal(r.invalid,5);assert.equal(r.tagged,0);
 const repeated=fixture();repeated.s.articles=[{...batchArticles()[0],context_id:'old-context'},{...batchArticles()[0],context_id:'new-context'}];const rr=await repeated.m.runScheduledNewsTags(repeated.s.clock+55000);assert.equal(rr.stopReason,'selection_conflict');assert.equal(repeated.s.providerCalls,1);assert.equal(repeated.s.calls.filter(c=>c.name==='llm_reserve_quality_deadline').length,1);
 for(const mode of['idle','paused','grant','configured','providerFail','settleError']){const{s,m}=fixture();s.articles=batchArticles();if(mode==='idle')s.articles=[];else if(mode==='grant')s.grant=null;else if(mode==='configured')s.configured=false;else s[mode]=true;const x=await m.runScheduledNewsTags(s.clock+55000);assert.ok(['idle','paused','unverified_max','uncertain'].includes(x.stopReason));assert.equal(x.considered,1);assert.ok(s.providerCalls<=1);}
 const{s,m}=fixture();let calls=0;const thrown=await m.runScheduledNewsTags(s.clock+55000,{now:()=>s.clock,run:async()=>{calls++;throw Error('private secret');}});assert.equal(thrown.stopReason,'unavailable');assert.equal(calls,1);
});

test('only boolean confirmed settlement permits continuation; null/unexpected receipt preserves uncertainty and stops',async()=>{
 for(const mode of['settleNull','settleUnexpected']){const{s,m}=fixture();s.articles=batchArticles();s[mode]=true;const r=await m.runScheduledNewsTags(s.clock+55000);assert.equal(r.stopReason,'uncertain');assert.equal(s.selectionIndex,1);assert.equal(s.providerCalls,1);assert.equal(s.calls.filter(c=>c.name==='llm_settle').length,1);assert.equal(s.calls.some(c=>c.name==='llm_settle_unverified_max'),false);assert.equal(s.calls.at(-1).name,'llm_mark_uncertain');}
});
