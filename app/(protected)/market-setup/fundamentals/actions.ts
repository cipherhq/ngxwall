'use server';
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {requireOwner} from '@/lib/auth/session';
import {adminClient,appOrigin} from '@/lib/auth/supabase';
import {parseFundamental} from '@/lib/rules/policy.mjs';
import {watDate} from '@/lib/market/validation.mjs';
export async function saveFundamental(form:FormData):Promise<void>{
 const owner=await requireOwner();let success=false;
 try{if((await headers()).get('origin')!==appOrigin())throw Error('Same origin required');const v=parseFundamental(form,watDate());const r=await adminClient().rpc('strategy_save_fundamental',{p_actor:owner.id,p_symbol:v.symbol,p_pe:v.pe,p_yield:v.dividendYield,p_as_of:v.asOf,p_source:v.sourceUrl});if(r.error)throw Error('Snapshot save failed');success=true;}catch{/* Never log payload or a supplied URL. */}
 redirect(`/market-setup/fundamentals?state=${success?'saved':'failed'}`);
}
