import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {readSignalsForJob} from '@/lib/signals/queries';
import {opportunityFingerprint} from './policy.mjs';
/** Cron authorization occurs at the route; this core never fabricates a user. */
export async function runPaperJobs():Promise<{status:string;proposals:number;execution:unknown}>{
 const db=adminClient(),now=new Date();const jobKey=`paper:${Math.floor(now.getTime()/60000)}`;
 const signals=await readSignalsForJob(now);
 const claimed=await db.rpc('paper_claim_job',{p_key:jobKey});if(claimed.error)throw Error('Paper job admission unavailable');if(!claimed.data)return{status:'disabled-or-already-claimed',proposals:0,execution:null};
 const thresholds=signals.signalThresholds??{minScore:60,minCoverage:80};
 const candidates=signals.unavailable?[]:signals.signals,inputs=[],failures:Array<{kind:string;detail:string;resolved_at?:string}>=[];
 if(signals.unavailable)failures.push({kind:'job_failed',detail:`Paper signal rejected: signals_unavailable; stage prefilter; job ${jobKey}.`});
 if(candidates.length>2000)throw Error('Paper signal candidate bound exceeded');
 for(const signal of candidates){
  const reason=signal.score===null?'score_missing':signal.score<thresholds.minScore?'score_below_threshold':signal.coverage<thresholds.minCoverage?'coverage_below_threshold':signal.stale?'stale':!signal.levels?'levels_missing':signal.volume===null||signal.volume<=0?'volume_missing':!signal.sector?'sector_missing':inputs.length>=20?'candidate_limit':null;
  if(reason){const symbol=/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(signal.symbol)?signal.symbol:'invalid_symbol';failures.push({kind:'job_failed',detail:`Paper signal rejected: ${reason}; stage prefilter; symbol ${symbol}; job ${jobKey}.`,resolved_at:new Date().toISOString()});continue;}
  inputs.push({signal,fingerprint:opportunityFingerprint(signal)});
 }
 if(failures.length){const logged=await db.from('app_operational_alerts').insert(failures);if(logged.error)throw Error('Paper signal rejection diagnostic unavailable');}
 if(Buffer.byteLength(JSON.stringify(inputs),'utf8')>1000000)throw Error('Paper signal snapshot exceeds safe bound');
 const result=await db.rpc('paper_run_job',{p_key:jobKey,p_token:claimed.data,p_signals:inputs});if(result.error)throw Error('Paper job failed');
 return{status:'completed',proposals:result.data?.proposals??0,execution:result.data};
}
