import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {readSignalsForJob} from '@/lib/signals/queries';
import {opportunityFingerprint} from './policy.mjs';
/** Cron authorization occurs at the route; this core never fabricates a user. */
export async function runPaperJobs(onRanked?:(symbols:string[])=>void,batch=0):Promise<{status:string;proposals:number;execution:unknown}>{
 const db=adminClient(),now=new Date();const jobKey=`paper:${Math.floor(now.getTime()/60000)}`;
 const signals=await readSignalsForJob(now);
 const claimed=await db.rpc('paper_claim_job',{p_key:jobKey});if(claimed.error)throw Error('Paper job admission unavailable');if(!claimed.data)return{status:'disabled-or-already-claimed',proposals:0,execution:null};
 const thresholds=signals.signalThresholds??{minScore:60,minCoverage:80};
 const candidates=signals.unavailable?[]:signals.signals,eligible:typeof candidates=[],counts:Record<string,number>={},examples:string[]=[];
 if(signals.unavailable)counts.signals_unavailable=1;
 if(candidates.length>2000)throw Error('Paper signal candidate bound exceeded');
 const reject=(reason:string,symbol:string)=>{
  const safe=/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol)?symbol:'invalid_symbol';
  counts[reason]=(counts[reason]??0)+1;if(examples.length<5)examples.push(safe);
 };
 for(const signal of candidates){
  const reason=signal.stale?'stale':signal.score===null?'score_missing':signal.score<thresholds.minScore?'score_below_threshold':signal.coverage<thresholds.minCoverage?'coverage_below_threshold':!signal.levels?'levels_missing':signal.volume===null||signal.volume<=0?'volume_missing':!signal.sector?'sector_missing':null;
  if(reason){reject(reason,signal.symbol);continue;}
  eligible.push(signal);
 }
 eligible.sort((a,b)=>(b.score??-1)-(a.score??-1)||(a.symbol<b.symbol?-1:a.symbol>b.symbol?1:0));
 for(const signal of eligible.slice(20))reject('candidate_limit',signal.symbol);
 const inputs=eligible.slice(0,20).map(signal=>({signal,fingerprint:opportunityFingerprint(signal)}));
 const payload={signals:inputs,counts,symbols:examples,unavailable:signals.unavailable};
 if(Buffer.byteLength(JSON.stringify(payload),'utf8')>1000000)throw Error('Paper signal snapshot exceeds safe bound');
 const result=await db.rpc('paper_run_job',{p_key:jobKey,p_token:claimed.data,p_signals:payload});if(result.error){
  const logged=await db.from('app_operational_alerts').insert([{kind:'job_failed',detail:`Paper job failed; stage paper_run_job; job ${jobKey}; reason database_error.`}]);
  if(logged.error)throw Error('Paper job diagnostic unavailable');throw Error('Paper job failed');
 }
 // Only the scheduled caller can opt in. No provider data enters execution.
 if(onRanked&&Number.isSafeInteger(batch)&&batch>=0){
   const symbols=candidates.filter(s=>!s.stale)
     .sort((a,b)=>(b.score??-1)-(a.score??-1)||a.symbol.localeCompare(b.symbol)).map(s=>s.symbol);
   if(symbols.length){
     const start=5*(batch%Math.ceil(symbols.length/5));
     onRanked(symbols.slice(start,start+5));
   }
 }
 return{status:'completed',proposals:result.data?.proposals??0,execution:result.data};
}
