import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';
function fixture(){
 const state={signals:[],thresholds:{minScore:60,minCoverage:80},alerts:[],rpcs:[],enabled:true,alertError:false,jobError:false,unavailable:false};
 const db={from(name){assert.equal(name,'app_operational_alerts');return{async insert(rows){state.alerts.push(...rows);return {error:state.alertError?Error('diagnostic unavailable'):null}}}},async rpc(name,args){state.rpcs.push({name,args});if(name==='paper_claim_job')return {data:state.enabled?'lease':null,error:null};if(name==='paper_run_job')return {data:{proposals:0},error:state.jobError?Error('secret'):null};throw Error('unexpected rpc');}};
 const deps={'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/signals/queries':{readSignalsForJob:async()=>({unavailable:state.unavailable,signals:state.signals,signalThresholds:state.thresholds})},'./policy.mjs':{opportunityFingerprint:s=>s.symbol}};
 const src=readFileSync(new URL('../lib/paper/jobs.ts',import.meta.url),'utf8'),js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,exports={};runInNewContext(`(function(exports,require){${js}\n})`,{Buffer,Date,JSON,Error})(exports,n=>{if(!(n in deps))throw Error(n);return deps[n]});return {state,run:exports.runPaperJobs};
}
const candidate=(symbol,changes={})=>({symbol,score:65,coverage:90,stale:false,levels:{entry:1},volume:100,sector:'Banking',...changes});
test('sends one bounded summary with reason counts and first five symbols to job transaction',async()=>{const {state,run}=fixture();state.thresholds={minScore:65,minCoverage:85};state.signals=[candidate('PASS'),candidate('LOW',{score:64}),candidate('LOW2',{score:64}),candidate('GAP',{coverage:84}),candidate('OLD',{stale:true}),candidate('OLD2',{stale:true}),candidate('OLD3',{stale:true})];await run();assert.equal(state.alerts.length,0);const p=state.rpcs.at(-1).args.p_signals;assert.equal(p.signals.length,1);assert.equal(p.counts.score_below_threshold,2);assert.equal(p.counts.coverage_below_threshold,1);assert.equal(p.counts.stale,3);assert.deepEqual(Array.from(p.symbols),['LOW','LOW2','GAP','OLD','OLD2']);});
test('disabled job does not log and failure creates one bounded active diagnostic',async()=>{let f=fixture();f.state.enabled=false;f.state.signals=[candidate('LOW',{score:0})];await f.run();assert.equal(f.state.alerts.length,0);f=fixture();f.state.jobError=true;f.state.signals=[candidate('LOW',{score:0})];await assert.rejects(f.run(),/Paper job failed/);assert.equal(f.state.alerts.length,1);assert.match(f.state.alerts[0].detail,/stage paper_run_job/);assert.doesNotMatch(f.state.alerts[0].detail,/secret/);});
test('unavailable inputs are explicitly counted and a no-exclusion job has empty counts',async()=>{let f=fixture();f.state.unavailable=true;await f.run();assert.equal(f.state.rpcs.at(-1).args.p_signals.counts.signals_unavailable,1);f=fixture();f.state.signals=[candidate('PASS')];await f.run();assert.equal(Object.keys(f.state.rpcs.at(-1).args.p_signals.counts).length,0);});

test('ranks eligible candidates before the bound, with deterministic ties and complete rejections',async()=>{
 const candidates=Array.from({length:24},(_,i)=>candidate(`T${String(i).padStart(2,'0')}`,{score:60+i}));
 candidates.push(candidate('AAA',{score:90}),candidate('ZZZ',{score:90}));
 const rejected=[candidate('LOW',{score:59}),candidate('GAP',{coverage:79}),candidate('LEVEL',{levels:null}),candidate('VOLUME',{volume:0}),candidate('SECTOR',{sector:null})];
 const expected=['AAA','ZZZ',...Array.from({length:18},(_,i)=>`T${String(23-i).padStart(2,'0')}`)];
 for(const ordered of [[...candidates,...rejected],[...rejected,...candidates].reverse()]){
  const {state,run}=fixture();state.signals=ordered;await run();const payload=state.rpcs.at(-1).args.p_signals;
  assert.deepEqual(Array.from(payload.signals,x=>x.signal.symbol),expected);
  assert.equal(payload.counts.candidate_limit,6);for(const reason of ['score_below_threshold','coverage_below_threshold','levels_missing','volume_missing','sector_missing'])assert.equal(payload.counts[reason],1);
  assert.ok(payload.signals.every(x=>x.fingerprint===x.signal.symbol&&candidates.includes(x.signal)));
 }
});

test('price not fresh is reported before the resulting null score',async()=>{
 const {state,run}=fixture();state.signals=[candidate('OLD',{score:null,stale:true}),candidate('GAP',{score:null,stale:true,price:null}),candidate('CALENDAR',{score:null,stale:true}),candidate('NOSCORE',{score:null})];
 await run();const payload=state.rpcs.at(-1).args.p_signals;assert.equal(payload.counts.stale,3);assert.equal(payload.counts.score_missing,1);assert.equal(payload.signals.length,0);
});

test('scheduled provider warming only receives up to five ranked symbols after execution',async()=>{
 const {state,run}=fixture();
 state.signals=[candidate('OLD',{stale:true}),...['F','B','C','A','D','E'].map(s=>candidate(s))];
 let symbols=[];
 await run(rows=>{assert.equal(state.rpcs.at(-1).name,'paper_run_job');symbols=Array.from(rows);});
 assert.deepEqual(symbols,['A','B','C','D','E']);
});

test('Investo batches include unscored companies and wrap without stale quotes',async()=>{
 const {state,run}=fixture();
 state.signals=[candidate('STALE',{stale:true}),...['A','B','C','D','E','F'].map(s=>candidate(s)),candidate('G',{score:null,levels:null})];
 let symbols=[];
 await run(rows=>{symbols=Array.from(rows);},1);
 assert.deepEqual(symbols,['F','G']);
 await run(rows=>{symbols=Array.from(rows);},2);
 assert.deepEqual(symbols,['A','B','C','D','E']);
});
