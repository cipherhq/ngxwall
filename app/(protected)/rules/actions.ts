'use server';
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {requireOwner,requireUser} from '@/lib/auth/session';
import {adminClient,appOrigin} from '@/lib/auth/supabase';
import {parseRulesForm} from '@/lib/rules/policy.mjs';
import {calculateSize,type SizeResult} from '@/lib/rules/sizing.mjs';
import {getRuleState} from '@/lib/rules/queries';
import {getSignal} from '@/lib/signals/queries';
async function sameOrigin(){if((await headers()).get('origin')!==appOrigin())throw Error('Same origin required');}
export async function saveRules(form:FormData):Promise<void>{
 const actor=await requireUser();let state='failed';
 try{await sameOrigin();const scope=form.get('scope'),raw=form.get('revision');if(scope!=='personal'&&scope!=='house'||typeof raw!=='string'||!/^\d{1,9}$/.test(raw))throw Error('Invalid save');if(scope==='house')await requireOwner();const rules=parseRulesForm(form);const r=await adminClient().rpc('strategy_save_rules',{p_actor:actor.id,p_scope:scope,p_expected:Number(raw),p_rules:rules});if(r.error){if(r.error.message.includes('revision conflict'))state='conflict';throw Error('Save failed');}state='saved';}catch{ /* Never log private payloads. */ }
 redirect(`/rules?state=${state}`);
}
export type CalculatorState={result:SizeResult|null;message:string};
export async function calculatePrivateSize(_previous:CalculatorState,form:FormData):Promise<CalculatorState>{
 await requireUser();try{
  await sameOrigin();const fields=['symbol','equity','cash','positionExposure','sectorExposure','coreExposure','satelliteExposure','drawdown','bucket'];const values:Record<string,string>={};
  for(const[k,v]of form.entries()){if(k.startsWith('$ACTION_'))continue;if(!fields.includes(k)||k in values||typeof v!=='string'||v.length>40)throw Error('Invalid input');values[k]=v;}
  if(!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(values.symbol??''))throw Error('Invalid symbol');const[state,signal]=await Promise.all([getRuleState(),getSignal(values.symbol)]);if(state.unavailable||!signal)throw Error('Data unavailable');
  const{symbol:_symbol,...input}=values;void _symbol;
  const result=calculateSize(input,state.personal.rules,{eligible:Boolean(signal.levels),stale:signal.stale,market:'NGX',currency:'NGN',sector:signal.sector,positiveVolume:signal.volume!==null&&signal.volume>0,entry:String(signal.price),avgDailyValue:String(signal.avgDailyValue)});
  return{result,message:`Personal rules revision ${state.personal.revision}. Reference sizing only; fees are not included and execution remains unavailable.`};
 }catch{return{result:null,message:'Sizing unavailable. Supply a consistent account snapshot and select a fresh eligible stock with a verified sector and complete history.'};}
}
