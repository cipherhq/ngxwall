import 'server-only';
import {unstable_noStore as noStore} from 'next/cache';
import {requireUser} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {DEFAULT_RULES,validateRules,type StrategyRules} from './policy.mjs';
export type RuleVersion={revision:number;rules:StrategyRules;createdAt:string|null};
export type RuleState={personal:RuleVersion;house:RuleVersion;personalHistory:RuleVersion[];houseHistory:RuleVersion[];unavailable:boolean;owner:boolean};
const defaults=():RuleVersion=>({revision:0,rules:{...DEFAULT_RULES},createdAt:null});
async function versions(scope:'personal'|'house',user:string){
 let q=adminClient().from('strategy_rule_versions').select('revision,rules,created_at').eq('scope',scope);
 q=scope==='personal'?q.eq('user_id',user):q.is('user_id',null);
 const r=await q.order('revision',{ascending:false}).limit(20);
 if(r.error)throw Error('Rules unavailable');return(r.data??[]).map(x=>({revision:x.revision,rules:validateRules(x.rules),createdAt:x.created_at}));
}
export async function getHouseRules():Promise<RuleVersion>{const user=await requireUser();noStore();return(await versions('house',user.id))[0]??defaults();}
export async function getRuleState():Promise<RuleState>{
 const user=await requireUser();noStore();try{const[p,h]=await Promise.all([versions('personal',user.id),versions('house',user.id)]);return{personal:p[0]??defaults(),house:h[0]??defaults(),personalHistory:p,houseHistory:h,unavailable:false,owner:user.role==='owner'};}catch{console.error('Strategy rules unavailable');return{personal:defaults(),house:defaults(),personalHistory:[],houseHistory:[],unavailable:true,owner:user.role==='owner'};}
}
