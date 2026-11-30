import test from'node:test';import assert from'node:assert/strict';import vm from'node:vm';import ts from'typescript';import{readFileSync}from'node:fs';import{createHash}from'node:crypto';
import*as policy from'../lib/market/recovery-policy.mjs';
const body=new TextEncoder().encode('%PDF-synthetic-only'),hash=createHash('sha256').update(body).digest('hex');
function fixture(options={}){
 const calls={rpc:[],policy:0,download:0};const target={trade_date:'2026-11-05',step:'summary',lease_token:'66000000-0000-4000-8000-000000000001',summary_sha256:null,shares_sha256:null,identities:null,...options.target};
 let time=0;const exports={};
 const mocks={
  'server-only':{},'node:crypto':{createHash},
  '@/lib/auth/supabase':{adminClient:()=>({rpc:async(name,args)=>{calls.rpc.push({name,args});if(name==='market_recovery_claim')return{data:options.empty?[]:[target]};if(name==='market_recovery_begin_request')return{data:'66000000-0000-4000-8000-000000000002'};return{data:true};}})},
  './document-cache':{documentCacheReader:{get:async()=>options.cache??null},documentCacheForPermit:()=>({synthetic:true})},
  './ngx-policy':{ensureNgxPolicy:async()=>{calls.policy++;return options.policy??{ready:true,refreshed:false};}},
  './download.mjs':{downloadNgxPdf:async(url,fetcher,_delay,cache)=>{calls.download++;assert.equal(url,policy.recoveryDocumentUrl(target.trade_date,target.step));assert.equal(fetcher,policy.recoveryPdfFetch);assert.equal(cache.synthetic,true);if(options.downloadError)throw Error(options.downloadError);return body;}},
  './request-permit':{recordNgxSourceResponse:async()=>{}},
  './official-document':{extractOfficialPages:async()=>[[]],officialSummaryText:()=>`Prices for Securities Traded as of ${target.trade_date.slice(8)}/${target.trade_date.slice(5,7)}/${target.trade_date.slice(0,4)}\nPrinted ${target.trade_date.slice(8)}/${target.trade_date.slice(5,7)}/${target.trade_date.slice(0,4)} 16:30:00`},
  './official-parser.mjs':{officialSummaryUrl:d=>'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+d.slice(8)+'-'+d.slice(5,7)+'-'+d.slice(0,4)+'.pdf',officialSharesUrl:()=>assert.fail('not needed')},
  './recovery-policy.mjs':policy,
  './official-shares-parser.mjs':{parseOfficialShares:()=>assert.fail('not needed')},
  './history-parser.mjs':{historicalUniverse:()=>assert.fail('not needed'),parseHistoricalSummary:()=>assert.fail('not needed')},
  './recovery-coordinator.mjs':{validateRecoveryProgress:()=>assert.fail('not needed')},
 };
 const source=readFileSync(new URL('../lib/market/history-recovery.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:name=>{assert.ok(Object.hasOwn(mocks,name),name);return mocks[name];},Uint8Array,Buffer,performance:{now:()=>{const prior=time;time+=options.elapsed??0;return prior;}},console});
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
