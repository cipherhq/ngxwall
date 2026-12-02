import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync}from'node:fs';import{createHash}from'node:crypto';
import*as policy from'../lib/market/recovery-policy.mjs';
import*as officialParser from'../lib/market/official-parser.mjs';
import*as sharesParser from'../lib/market/official-shares-parser.mjs';
import*as historyParser from'../lib/market/history-parser.mjs';
import{downloadNgxPdf as actualDownload}from'../lib/market/download.mjs';
const body=new TextEncoder().encode('%PDF-synthetic-only'),hash=createHash('sha256').update(body).digest('hex');
function fixture(options={}){
 const calls={rpc:[],policy:0,download:0,admitted:0,alerts:[],checkpoints:[]};let stopped=false;const target={trade_date:'2026-11-05',step:'summary',cache_only:false,cache_claim_url:null,cache_claim_sha256:null,lease_token:'66000000-0000-4000-8000-000000000001',summary_sha256:null,shares_sha256:null,identities:null,...options.target};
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
  './document-cache':{documentCacheReader:{get:async(url)=>{if(options.cacheError)throw Error(options.cacheError);return options.cacheByUrl?.[url]??options.cache??null;}},documentCacheForPermit:()=>({synthetic:true,get:async()=>null,admit:async()=>{calls.admitted++;return true;},put:async()=>assert.fail('HTTP failure must not write a document')})},
  './dec1-evening.mjs':{dec1EveningSource:(date,slot)=>date==='2026-12-01'&&slot==='dec1-recovery'},
  './ngx-policy':{ensureNgxPolicy:async()=>{calls.policy++;if(options.policyThrow)throw Error('Synthetic policy release failure');return options.policy??{ready:true,refreshed:false};}},
  './download.mjs':{downloadNgxPdf:async(url,fetcher,_delay,cache)=>{calls.download++;assert.equal(url,policy.recoveryDocumentUrl(target.trade_date,target.step));assert.equal(fetcher,policy.recoveryPdfFetch);assert.equal(cache.synthetic,true);if(options.httpStatus)return actualDownload(url,(u,o)=>fetcher(u,o,async()=>new Response('',{status:options.httpStatus,headers:options.retryAfter?{'Retry-After':options.retryAfter}:{}})),undefined,cache);if(options.responseError)throw Object.assign(Error('Synthetic source response'),options.responseError);if(options.downloadError)throw Error(options.downloadError);return body;}},
  './request-permit':{recordNgxSourceResponse:async()=>{}},
  './official-document':{extractOfficialPages:async bytes=>options.pagesFor?.(bytes)??[[]],officialSummaryText:()=>options.summaryText??`Prices for Securities Traded as of ${target.trade_date.slice(8)}/${target.trade_date.slice(5,7)}/${target.trade_date.slice(0,4)}\nPrinted ${target.trade_date.slice(8)}/${target.trade_date.slice(5,7)}/${target.trade_date.slice(0,4)} 16:30:00`},
  './official-parser.mjs':officialParser,
  './recovery-policy.mjs':policy,
  './official-shares-parser.mjs':options.realParsers?sharesParser:{parseOfficialShares:()=>({names:new Map([['SYNTHETIC ALPHA PLC',[{symbol:'ALPHA'}]]])})},
  './history-parser.mjs':options.realParsers?historyParser:{historicalUniverse:()=>{},parseHistoricalSummary:()=>({records:[{symbol:'ALPHA'}]})},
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

test('exhausted livecache-only claim validates boundbytes without policy/download/begin/admit calls',async()=>{
 const input={target:{cache_only:true,cache_claim_url:officialParser.officialSummaryUrl('2026-11-05'),cache_claim_sha256:hash},cache:{body}};
 const f=fixture(input);await f.run();assert.equal(f.calls.checkpoints[0].p_sha,hash);assert.equal(f.calls.policy,0);assert.equal(f.calls.download,0);assert.equal(f.calls.admitted,0);assert.equal(f.calls.rpc.filter(x=>x.name==='market_recovery_begin_request').length,0);
 for(const options of [{...input,cache:null},{...input,cacheError:'Invalid cached document'},{...input,target:{...input.target,cache_claim_sha256:'a'.repeat(64)}},{...input,target:{...input.target,cache_claim_url:officialParser.officialSharesUrl('2026-11-05')}}]){
  const bad=fixture(options);await bad.run();assert.equal(bad.calls.checkpoints[0].p_error,'cached_document_invalid');assert.equal(bad.calls.policy,0);assert.equal(bad.calls.download,0);assert.equal(bad.calls.admitted,0);
 }
 const unavailable=fixture({...input,cacheError:'Document cache unavailable'});await assert.rejects(()=>unavailable.run(),/unavailable/);assert.equal(unavailable.calls.checkpoints.length,0);assert.equal(unavailable.calls.policy,0);assert.equal(unavailable.calls.download,0);
});

test('cached-only summary/shares and import use real strict historical parsers and independent complete equity/REIT set',async()=>{
 const date='2026-11-05',summaryText='Prices for Securities Traded as of 05/11/2026\nPrinted 05/11/2026 16:08:43.043\nPrice List (Equities)\nS/N BANKING MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n1 SYNTHETIC ALPHA PLC 10.00 10.00 - 1 100000\n2 SYNTHETIC BETA REIT 20.00 11.00 - 1 100001\nPRICES FOR MUTUAL FUND SECURITIES\nS/N MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME\n3 TEST FUND 30.00 12.00 - 1 5\nEQUITIES TOTALS 3 200006';
 // Public synthetic source-shaped extracted PDF items, independently specified;
 // actual strict parsers, complete universe and fund boundary are not mocked.
 const sharesPages=[[{x:50,y:750,text:'List of Equities as of Date 05/11/2026'},{x:28,y:700,text:'ALPHA'},{x:92,y:700,text:'SYNTHETIC ALPHA PLC'},{x:400,y:700,text:'1,000,000'},{x:480,y:700,text:'10.00'},{x:28,y:650,text:'BETAREIT'},{x:92,y:650,text:'SYNTHETIC BETA REIT'},{x:400,y:650,text:'2,000,000'},{x:480,y:650,text:'11.00'},{x:50,y:30,text:'Page 1 of 1'}]];
 const sharesBody=new TextEncoder().encode('%PDF-synthetic-shares-items'),sharesHash=createHash('sha256').update(sharesBody).digest('hex'),identities=[{name:'SYNTHETIC ALPHA PLC',symbol:'ALPHA'},{name:'SYNTHETIC BETA REIT',symbol:'BETAREIT'}];
 const shared={realParsers:true,summaryText,pagesFor:bytes=>createHash('sha256').update(bytes).digest('hex')===sharesHash?sharesPages:[[]]};
 for(const step of['summary','shares']){
  const b=step==='summary'?body:sharesBody,h=step==='summary'?hash:sharesHash;
  const f=fixture({...shared,target:{step,cache_only:true,cache_claim_url:policy.recoveryDocumentUrl(date,step),cache_claim_sha256:h},cache:{body:b}});await f.run();assert.equal(f.calls.checkpoints[0].p_sha,h);if(step==='shares')assert.deepEqual(JSON.parse(JSON.stringify(f.calls.checkpoints[0].p_identities)),identities);assert.equal(f.calls.policy,0);assert.equal(f.calls.download,0);assert.equal(f.calls.admitted,0);
 }
 const f=fixture({...shared,target:{step:'import',summary_sha256:hash,shares_sha256:sharesHash,identities},cacheByUrl:{[officialParser.officialSummaryUrl(date)]:{body},[officialParser.officialSharesUrl(date)]:{body:sharesBody}}});await f.run();const imported=f.calls.rpc.find(x=>x.name==='market_recovery_import');assert.ok(imported);assert.deepEqual(JSON.parse(JSON.stringify(imported.args.p_records.map(r=>({symbol:r.symbol,close:r.close,volume:r.volume,name:r.name,open:r.open,high:r.high,low:r.low})))),[{symbol:'ALPHA',close:10,volume:100000,name:'SYNTHETIC ALPHA PLC',open:null,high:null,low:null},{symbol:'BETAREIT',close:11,volume:100001,name:'SYNTHETIC BETA REIT',open:null,high:null,low:null}]);assert.equal(f.calls.download,0);assert.equal(f.calls.policy,0);
 const bad=fixture({...shared,summaryText:summaryText.replace('EQUITIES TOTALS 3 200006','EQUITIES TOTALS 3 200007'),target:{cache_only:true,cache_claim_url:officialParser.officialSummaryUrl(date),cache_claim_sha256:hash},cache:{body}});
 // Summary stage validates edition; strict full-universe validation is repeated
 // at import, which rejects the independent incorrect total before any RPC.
 await bad.run();const badImport=fixture({...shared,summaryText:summaryText.replace('EQUITIES TOTALS 3 200006','EQUITIES TOTALS 3 200007'),target:{step:'import',summary_sha256:hash,shares_sha256:sharesHash,identities},cacheByUrl:{[officialParser.officialSummaryUrl(date)]:{body},[officialParser.officialSharesUrl(date)]:{body:sharesBody}}});await badImport.run();assert.equal(badImport.calls.rpc.some(x=>x.name==='market_recovery_import'),false);assert.equal(badImport.calls.checkpoints[0].p_error,'invalid_document');
});
