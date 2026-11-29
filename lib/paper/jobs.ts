import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {readSignalsForJob} from '@/lib/signals/queries';
import {opportunityFingerprint} from './policy.mjs';
/** Cron authorization occurs at the route; this core never fabricates a user. */
export async function runPaperJobs():Promise<{status:string;proposals:number;execution:unknown}>{
 const db=adminClient(),now=new Date();const jobKey=`paper:${Math.floor(now.getTime()/60000)}`;
 const signals=await readSignalsForJob(now);
 const inputs=signals.unavailable?[]:signals.signals.filter(s=>s.score!==null&&s.score>=70&&s.coverage===100&&!s.stale&&s.levels&&s.volume!==null&&s.volume>0&&s.sector).slice(0,20).map(signal=>({signal,fingerprint:opportunityFingerprint(signal)}));
 if(Buffer.byteLength(JSON.stringify(inputs),'utf8')>1000000)throw Error('Paper signal snapshot exceeds safe bound');
 const claimed=await db.rpc('paper_claim_job',{p_key:jobKey});if(claimed.error)throw Error('Paper job admission unavailable');if(!claimed.data)return{status:'disabled-or-already-claimed',proposals:0,execution:null};
 const result=await db.rpc('paper_run_job',{p_key:jobKey,p_token:claimed.data,p_signals:inputs});if(result.error)throw Error('Paper job failed');
 return{status:'completed',proposals:result.data?.proposals??0,execution:result.data};
}
