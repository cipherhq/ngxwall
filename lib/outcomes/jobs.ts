import 'server-only';
import {OUTCOMES_ENABLED} from './release';
import {adminClient} from '@/lib/auth/supabase';
/** Invoked only by the existing authorized stored-data scheduler/manual route. */
export async function runOutcomeJobs():Promise<{status:'completed'|'already-claimed';processed:number}>{
 if(!OUTCOMES_ENABLED)return{status:'already-claimed',processed:0};
 const db=adminClient();const claim=await db.rpc('outcome_claim_job');if(claim.error)throw Error('Outcome admission unavailable');if(!claim.data)return{status:'already-claimed',processed:0};
 const result=await db.rpc('outcome_run_job',{p_token:claim.data});if(result.error||!Number.isSafeInteger(result.data)||result.data<0||result.data>100)throw Error('Outcome processing unavailable');return{status:'completed',processed:result.data};
}
