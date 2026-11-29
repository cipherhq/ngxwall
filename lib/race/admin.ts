import 'server-only';
import {requireOwner} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {validateBenchmark} from './policy.mjs';
export async function saveBenchmarkObservation(input:unknown):Promise<void>{const owner=await requireOwner();const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const observation=validateBenchmark(input,today);const r=await adminClient().rpc('race_save_benchmark',{p_actor:owner.id,p_input:observation});if(r.error)throw Error('Verified observation could not be recorded. Corrections must reference the current revision of the same series and date.');}
