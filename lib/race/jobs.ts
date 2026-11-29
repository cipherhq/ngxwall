import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
/** Called after authorized cron/manual admission. No synthetic user identity. */
export async function runRaceJobs():Promise<{status:string;processed:number;written:number;blocked:number}>{const db=adminClient(),key=`race:${Math.floor(Date.now()/60000)}`;const claim=await db.rpc('race_claim_job',{p_key:key});if(claim.error)throw Error('Race job admission unavailable');if(!claim.data)return {status:'already-claimed',processed:0,written:0,blocked:0};const result=await db.rpc('race_run_job',{p_key:key,p_token:claim.data});if(result.error)throw Error('Race job failed');return {status:'completed',processed:result.data?.processed??0,written:result.data?.written??0,blocked:result.data?.blocked??0};}
