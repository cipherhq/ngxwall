import 'server-only';
import {requireOwner} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
export function parseCapMicro(value:unknown):number{
 if(typeof value!=='string'||!/^\d{1,4}(?:\.\d{1,6})?$/.test(value))throw Error('Enter a valid dollar cap with at most six decimals.');
 const [whole,fraction='']=value.split('.');const micro=BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0'));
 if(micro>1000000000n)throw Error('Cap exceeds supported maximum.');return Number(micro);
}
/** Caller is a same-origin rate-limited owner action; identity is re-derived. */
export async function setDailyCap(value:unknown):Promise<void>{
 const owner=await requireOwner(),micro=parseCapMicro(value);
 const r=await adminClient().rpc('llm_owner_set_cap',{p_owner:owner.id,p_cap_micro:micro});
 if(r.error)throw Error('Budget update failed.');
}
export async function reconcileUsage(input:{reservation:unknown;input:unknown;output:unknown;cached:unknown;request:unknown}):Promise<void>{
 const owner=await requireOwner();
 if(typeof input.reservation!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.reservation)||typeof input.request!=='string'||!/^[\w.:-]{1,200}$/.test(input.request))throw Error('Verified reservation and provider request ID are required.');
 const n=(v:unknown,max:number)=>{if(typeof v!=='string'||!/^\d{1,7}$/.test(v)||Number(v)>max)throw Error('Invalid verified token usage.');return Number(v)};
 const tokens={p_input:n(input.input,1047576),p_output:n(input.output,6000),p_cached:n(input.cached,1047576)};
 if(tokens.p_cached>tokens.p_input)throw Error('Invalid cached token usage.');
 const r=await adminClient().rpc('llm_owner_reconcile',{p_owner:owner.id,p_reservation:input.reservation,...tokens,p_request:input.request});
 if(r.error)throw Error('Usage reconciliation failed.');
}

export async function resumeTagging():Promise<void>{
 const owner=await requireOwner();
 const r=await adminClient().rpc('llm_owner_resume',{p_owner:owner.id});
 if(r.error)throw Error('Usage or pricing still requires reconciliation.');
}

/** Explicit recovery only; callers cannot supply a cost or token estimate. */
export async function recoverUnverifiedMaximum(reservation:unknown):Promise<void>{
 const owner=await requireOwner();
 if(typeof reservation!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reservation))throw Error('A valid reservation is required.');
 const r=await adminClient().rpc('llm_owner_recover_unverified_max',{p_owner:owner.id,p_reservation:reservation,p_reason:'unknown'});
 if(r.error)throw Error('Conservative usage recovery failed.');
}
