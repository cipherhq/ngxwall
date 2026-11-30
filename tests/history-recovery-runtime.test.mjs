import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync}from'node:fs';import{createHash}from'node:crypto';
import*as policy from'../lib/market/recovery-policy.mjs';
import*as officialParser from'../lib/market/official-parser.mjs';
import{downloadNgxPdf as actualDownload}from'../lib/market/download.mjs';
const body=new TextEncoder().encode('%PDF-synthetic-only'),hash=createHash('sha256').update(body).digest('hex');
function fixture(options={}){
 const calls={rpc:[],policy:0,download:0,admitted:0,alerts:[],checkpoints:[]};let stopped=false;const target={trade_date:'2026-11-05',step:'summary',lease_token:'66000000-0000-4000-8000-000000000001',summary_sha256:null,shares_sha256:null,identities:null,...options.target};
 let time=0;const exports={};
 const mocks={
  'server-only':{},'node:crypto':{createHash},
  '@/lib/auth/supabase':{adminClient:()=>({rpc:async(name,args)=>{
   calls.rpc.push({name,args});
   if(name==='market_recovery_claim')return{data:options.empty?[]:[target]};
   if(name==='market_recovery_begin_request')return{data:'66000000-0000-4000-8000-000000000002'};
   if(name==='market_ngx_throttle')return options.throttleFailure?{data:false}:{data:true};
   if(name==='market_set_ngx_collection'){stopped=true;return{data:'stopped'};}
   if(name==='market_end_ngx_request')return options.releaseFailure?{data:false}:{data:true};
   if(name==='market_recovery_import'){if(options.importThrow)throw Error('Synthetic transport failure');return options.importError?{error:options.importError}:{data:1};}
   if(name==='market_recovery_checkpoint'){
    if(options.checkpointThrow)throw Error('Synthetic checkpoint transport failure');
    if(stopped||options.checkpointFailure)return{data:false};
    calls.checkpoints.push(args);return{data:true};
   }
   return{data:true};
  }})},
  '@/lib/alerts':{emitAlert:async event=>{calls.alerts.push(event);return true;}},
  './document-cache':{documentCacheReader:{get:async()=>{if(options.cacheError)throw Error(options.cacheError);return options.cache??null;}},documentCacheForPermit:()=>({synthetic:true,get:async()=>null,admit:async()=>{calls.admitted++;return true;},put:async()=>assert.fail('HTTP failure must not write a document')})},
  './ngx-policy':{ensureNgxPolicy:async()=>{calls.policy++;if(options.policyThrow)throw Error('Synthetic policy release failure');return options.policy??{ready:true,refreshed:false};}},
  './download.mjs':{downloadNgxPdf:async(url,fetcher,_delay,cache)=>{calls.download++;assert.equal(url,policy.recoveryDocumentUrl(target.trade_date,target.step));assert.equal(fetcher,policy.recoveryPdfFetch);assert.equal(cache.synthetic,true);if(options.httpStatus)return actualDownload(url,(u,o)=>fetcher(u,o,async()=>new Response('',{status:options.httpStatus,headers:options.retryAfter?{'Retry-After':options.retryAfter}:{}})),undefined,cache);if(options.responseError)throw Object.assign(Error('Synthetic source response'),options.responseError);if(options.downloadError)throw Error(options.downloadError);return body;}},
  './request-permit':{recordNgxSourceResponse:async()=>{}},
  './official-document':{extractOfficialPages:async()=>[[]],officialSummaryText:()=>`Prices for Securities Traded as of ${target.trade_date.slice(8)}/${target.trade_date.slice(5,7)}/${target.trade_date.slice(0,4)}\nPrinted ${target.trade_date.slice(8)}/${target.trade_date.slice(5,7)}/${target.trade_date.slice(0,4)} 16:30:00`},
  './official-parser.mjs':officialParser,
  './recovery-policy.mjs':policy,
  './official-shares-parser.mjs':{parseOfficialShares:()=>({names:new Map([['SYNTHETIC ALPHA PLC',[{symbol:'ALPHA'}]]])})},
  './history-parser.mjs':{historicalUniverse:()=>{},parseHistoricalSummary:()=>({records:[{symbol:'ALPHA'}]})},
  './recovery-coordinator.mjs':{validateRecoveryProgress:()=>assert.fail('not needed')},
 };
 const shared={};
 vm.runInNewContext(ts.transpileModule(readFileSync(new URL('../lib/market/request-permit.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:shared,require:name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];},Error});
 mocks['./request-permit']=shared;
 const source=readFileSync(new URL('../lib/market/history-recovery.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];},Error,Uint8Array,Buffer,performance:{now:()=>{const prior=time;time+=options.elapsed??0;return prior;}},console});
 return{calls,run:exports.resumeHistoryRecovery};
}
test('one bounded recovery invocation downloads at most one data document and saves its actual hash underclaim',async()=>{
 const f=fixture();await f.run();assert.equal(f.calls.download,1);assert.equal(f.calls.policy,1);
 const checkpoint=f.calls.rpc.find(x=>x.name==='market_recovery_checkpoint');assert.equal(checkpoint.args.p_sha,hash);assert.equal(checkpoint.args.p_date,'2026-11-05');assert.ok(checkpoint.args.p_token);assert.equal(f.calls.rpc.filter(x=>x.name==='market_recovery_begin_request').length,1);assert.equal(f.calls.rpc.filter(x=>x.name==='market_end_ngx_request').length,1);
});
test('current policy actualrefresh endsnetworkstage; unknownpolicy/deadline/cached-onlybadsummary never grant datarequest',async()=>{
 for(const opts of [{policy:{ready:true,refreshed:true}},{policy:{ready:false,refreshed:false}},{elapsed:25000},{target:{trade_date:'2026-10-30',step:'summary'}},{target:{trade_date:'2026-10-30',step:'summary'},cache:{body}}]){
  const f=fixture(opts);await f.run();assert.equal(f.calls.download,0);assert.equal(f.calls.rpc.filter(x=>x.name==='market_recovery_begin_request').length,0);assert.equal(f.calls.rpc.filter(x=>x.name==='market_recovery_checkpoint').length,1);
 }
});
test('networkfailure consumes one alreadyadmittedworkstep and persistsfailure without localretry; noclaim doesnothing',async()=>{
 const f=fixture({downloadError:'synthetic HTTP failure'});await f.run();assert.equal(f.calls.download,1);assert.equal(f.calls.rpc.find(x=>x.name==='market_recovery_checkpoint').args.p_error,'request_failed');
 const idle=fixture({empty:true});await idle.run();assert.equal(idle.calls.rpc.length,1);assert.equal(idle.calls.policy,0);assert.equal(idle.calls.download,0);
});

test('actual response callback saves exact429RetryAfter before pending retry and releases its permit once',async()=>{
 const f=fixture({httpStatus:429,retryAfter:'600'});await f.run();
 const throttle=f.calls.rpc.find(x=>x.name==='market_ngx_throttle');assert.equal(throttle.args.p_seconds,600);assert.equal(f.calls.admitted,1);assert.equal(f.calls.download,1);assert.equal(f.calls.rpc.filter(x=>x.name==='market_end_ngx_request').length,1);
 assert.equal(f.calls.checkpoints.length,1);assert.equal(f.calls.checkpoints[0].p_error,'request_failed');assert.equal(f.calls.rpc.filter(x=>x.name==='market_set_ngx_collection').length,0);
});
test('response bookkeeping failure stops with honestoperational notice and escapes without forged documentterminal',async()=>{
 const f=fixture({httpStatus:429,retryAfter:'600',throttleFailure:true});await assert.rejects(()=>f.run(),/bookkeeping unavailable/);
 assert.equal(f.calls.rpc.filter(x=>x.name==='market_ngx_throttle').length,1);assert.equal(f.calls.rpc.filter(x=>x.name==='market_set_ngx_collection').length,1);assert.equal(f.calls.checkpoints.length,0);assert.equal(f.calls.rpc.filter(x=>x.name==='market_recovery_checkpoint').length,0);assert.equal(f.calls.alerts.length,1);assert.match(f.calls.alerts[0].detail,/response bookkeeping failed/);assert.doesNotMatch(f.calls.alerts[0].detail,/source denial|NGX object/);
});
test('cache transport/release/checkpoint infrastructurefailures escape once with no terminal sourceclaim',async()=>{
 for(const options of [{cacheError:'Document cache unavailable'},{releaseFailure:true},{checkpointFailure:true},{checkpointThrow:true},{policyThrow:true},{downloadError:'Document cache unavailable'},{downloadError:'NGX policy binding unavailable'}]){
  const f=fixture(options);await assert.rejects(()=>f.run(),/unavailable|rejected/);assert.equal(f.calls.checkpoints.length,0);assert.ok(f.calls.rpc.filter(x=>x.name==='market_recovery_checkpoint').length<=1);assert.ok(f.calls.download<=1);
 }
 const corrupt=fixture({cacheError:'Invalid cached document'});await corrupt.run();assert.equal(corrupt.calls.checkpoints[0].p_error,'invalid_document');
 const corruptOctober=fixture({cacheError:'Invalid cached document',target:{trade_date:'2026-10-30',step:'summary'}});await corruptOctober.run();assert.equal(corruptOctober.calls.checkpoints[0].p_error,'cached_summary_invalid');
});
test('import operational errors and leaseexpiry escape; onlyknownSQLcontent/calendar/conflict facts become terminal reasons',async()=>{
 const input={target:{step:'import',summary_sha256:hash,shares_sha256:hash,identities:[{name:'SYNTHETIC ALPHA PLC',symbol:'ALPHA'}]},cache:{body}};
 for(const failure of [{importError:{code:'XX000',message:'Database unavailable'}},{importError:{code:'P0001',message:'Recovery lease expired'}},{importThrow:true}]){
  const f=fixture({...input,...failure});await assert.rejects(()=>f.run(),/unavailable/);assert.equal(f.calls.checkpoints.length,0);assert.equal(f.calls.download,0);
 }
 for(const[message,reason]of[['Calendar conflict','calendar_conflict'],['Conflicting historical price','historical_conflict'],['Shares evidence changed','invalid_document']]){
  const f=fixture({...input,importError:{code:'P0001',message}});await f.run();assert.equal(f.calls.checkpoints.length,1);assert.equal(f.calls.checkpoints[0].p_error,reason);
 }
});
test('actual403callback durablyStops and postStop livefence rejects progress without publishing aterminal',async()=>{
 const f=fixture({httpStatus:403});await assert.rejects(()=>f.run(),/rejected/);assert.equal(f.calls.rpc.filter(x=>x.name==='market_set_ngx_collection').length,1);assert.equal(f.calls.rpc.filter(x=>x.name==='market_ngx_throttle').length,0);assert.equal(f.calls.checkpoints.length,0);assert.equal(f.calls.download,1);
});
