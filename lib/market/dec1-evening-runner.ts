import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {dec1EveningWindow} from './dec1-evening.mjs';
import {resumeDailyNgx} from './daily-continuation';
import {runPublicationCheck} from './publication-runner';
/** One trusted invocation advances one phase; DB identity owns all budgets. */
export async function runDec1EveningRecovery(deadlineAt:number):Promise<boolean>{
 if(!dec1EveningWindow())return false;
 const state=await adminClient().rpc('market_dec1_evening_live');
 if(state.error)throw Error('Evening recovery state unavailable');
 // Handle this fixed late window without falling into ordinary slot replay.
 if(state.data!==true||Date.now()+30000>=deadlineAt)return true;
 if(!await resumeDailyNgx(deadlineAt))await runPublicationCheck(deadlineAt);
 return true;
}
export {dec1EveningInertTick} from './dec1-evening.mjs';
