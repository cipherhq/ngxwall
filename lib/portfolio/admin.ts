import 'server-only';
import {requireUser} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {emitAlert} from '@/lib/alerts';
import {moneyInput,realDate,revision} from './policy.mjs';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const expectedErrors=new Set(['Active user required','Invalid portfolio input','Expected revision required','Invalid holding','Invalid cash','Invalid goal','Invalid portfolio kind','Stale holding revision','Stale cash revision','Stale goal revision','Stale snapshot revision','Current session valuation prerequisites unavailable']);
async function operationalFailure(){
 console.error('Private tracking write failed');
 try{if(!await emitAlert({kind:'job_failed',detail:'Private Portfolio or goal processing failed. Check owner operations.'}))console.error('Private tracking alert persistence unavailable');}
 catch{console.error('Private tracking alert persistence unavailable');}
}
async function call(name:string,args:Record<string,unknown>,message:string){
 let result;
 try{result=await adminClient().rpc(name,args);}catch{await operationalFailure();throw Error(message);}
 if(result?.error){
  if(result.error.code!=='P0001'||!expectedErrors.has(result.error.message))await operationalFailure();
  throw Error(message);
 }
 if(typeof result?.data!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.data)){await operationalFailure();throw Error(message);}
 return result.data;
}
async function save(kind:string,input:unknown){const user=await requireUser();return call('portfolio_save_revision',{p_actor:user.id,p_kind:kind,p_input:input},'Portfolio update could not be recorded. Refresh and try again.');}
export async function saveHolding(input:{symbol:string;quantity:string;totalCost:string;asOf:string;expectedRevision:string|null}){if(!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(input.symbol)||!/^\d{1,13}$/.test(input.quantity)||BigInt(input.quantity)>1000000000000n)throw Error('Valid whole-share quantity required');moneyInput(input.totalCost);realDate(input.asOf,today());revision(input.expectedRevision);if(BigInt(input.quantity)===0n&&BigInt(input.totalCost.replace('.','').replace(/^0+/, '')||'0')!==0n)throw Error('Closed positions require zero basis');return save('holding',input);}
export async function saveCash(input:{amount:string;asOf:string;expectedRevision:string|null}){moneyInput(input.amount);realDate(input.asOf,today());revision(input.expectedRevision);return save('cash',input);}
export async function saveGoal(input:{startValue:string;targetValue:string;startDate:string;endDate:string;expectedRevision:string|null}){moneyInput(input.startValue);moneyInput(input.targetValue);realDate(input.startDate,'2099-12-31');realDate(input.endDate,'2099-12-31');revision(input.expectedRevision);return save('goal',input);}
export async function captureGoalValue(input:{expectedGoalRevision:string;expectedSnapshotRevision:string|null}){const user=await requireUser();revision(input.expectedGoalRevision);revision(input.expectedSnapshotRevision);return call('portfolio_capture_goal',{p_actor:user.id,p_expected_goal:input.expectedGoalRevision,p_expected_snapshot:input.expectedSnapshotRevision},'Current value could not be recorded. Refresh and check session prerequisites.');}
