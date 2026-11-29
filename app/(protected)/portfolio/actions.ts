'use server';
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {requireUser} from '@/lib/auth/session';
import {appOrigin} from '@/lib/auth/supabase';
import {saveHolding,saveCash,saveGoal,captureGoalValue} from '@/lib/portfolio/admin';

async function admit(form:FormData,keys:string[]){
 await requireUser();
 if((await headers()).get('origin')!==appOrigin())throw Error('Same origin required');
 for(const key of form.keys())if(!keys.includes(key)&&!key.startsWith('$ACTION_'))throw Error('Invalid input');
 const values:Record<string,string>={};
 for(const key of keys){const fields=form.getAll(key);if(fields.length!==1||typeof fields[0]!=='string'||fields[0].length>100)throw Error('Invalid input');values[key]=fields[0];}
 return values;
}
export async function recordHolding(form:FormData){
 await requireUser();let state='failed';try{const v=await admit(form,['symbol','quantity','totalCost','asOf','expectedRevision']);await saveHolding({symbol:v.symbol,quantity:v.quantity,totalCost:v.totalCost,asOf:v.asOf,expectedRevision:v.expectedRevision||null});state='saved';}catch{}redirect(`/portfolio?state=${state}`);
}
export async function recordCash(form:FormData){
 await requireUser();let state='failed';try{const v=await admit(form,['amount','asOf','expectedRevision']);await saveCash({amount:v.amount,asOf:v.asOf,expectedRevision:v.expectedRevision||null});state='saved';}catch{}redirect(`/portfolio?state=${state}`);
}
export async function recordGoal(form:FormData){
 await requireUser();let state='failed';try{const v=await admit(form,['startValue','targetValue','startDate','endDate','expectedRevision']);await saveGoal({startValue:v.startValue,targetValue:v.targetValue,startDate:v.startDate,endDate:v.endDate,expectedRevision:v.expectedRevision||null});state='saved';}catch{}redirect(`/goal?state=${state}`);
}
export async function recordCurrentValue(form:FormData){
 await requireUser();let state='failed';try{const v=await admit(form,['expectedGoalRevision','expectedSnapshotRevision']);await captureGoalValue({expectedGoalRevision:v.expectedGoalRevision,expectedSnapshotRevision:v.expectedSnapshotRevision||null});state='captured';}catch{}redirect(`/goal?state=${state}`);
}
