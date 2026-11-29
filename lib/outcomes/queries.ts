import 'server-only';
import {OUTCOMES_ENABLED} from './release';
import {unstable_noStore as noStore} from 'next/cache';
import {requireUser} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {OUTCOME_POLICY_VERSION,exactDecimal,exactMinorMoney,metricCount} from './policy.mjs';
export type OutcomeCounts={target:number;stop:number;horizon:number;pending:number;unfilled:number;incomplete:number};
export type OutcomeSummary={counts:OutcomeCounts;mature:number;targetHitRate:string|null;averageGrossReturnPct:string|null};
export type OutcomeScorecard=OutcomeSummary&{unavailable:boolean;asOf:string|null;policyVersion:string;similar:null|(OutcomeSummary&{sector:string;eventType:string;before:string});items:Array<{id:string;symbol:string;createdAt:string;status:string;entryDate:string|null;exitDate:string|null;grossReturnPct:string|null}>};
export type VetoState={unavailable:boolean;asOf:string|null;buyOnly:true;counts:{completed:number;pending:number;open:number;partial:number;unfilled:number;incomplete:number;unsupportedExit:number;breakEven:number;wins:number;losses:number};netPnl:string|null;profitableHitRate:string|null;averageWinLossRatio:string|null;approved:{closed:number;open:number;partial:number;unfilled:number;netPnl:string|null;profitableHitRate:string|null;averageWinLossRatio:string|null};aiOverlap:{closed:number;netPnl:string|null};items:Array<{id:string;symbol:string;status:string;entryDate:string|null;exitDate:string|null;quantity:string|null;netPnl:string|null}>};
const emptySummary=():OutcomeSummary=>({counts:{target:0,stop:0,horizon:0,pending:0,unfilled:0,incomplete:0},mature:0,targetHitRate:null,averageGrossReturnPct:null});
const object=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Outcome data unavailable');return v as Record<string,unknown>;};
const text=(v:unknown):string=>{if(typeof v!=='string'||v.length>500)throw Error('Outcome data unavailable');return v;};
const nullableText=(v:unknown)=>v===null?null:text(v);
function summary(v:unknown):OutcomeSummary{const d=object(v),c=object(d.counts);return{counts:{target:metricCount(c.target),stop:metricCount(c.stop),horizon:metricCount(c.horizon),pending:metricCount(c.pending),unfilled:metricCount(c.unfilled),incomplete:metricCount(c.incomplete)},mature:metricCount(d.mature),targetHitRate:exactDecimal(d.targetHitRate),averageGrossReturnPct:exactDecimal(d.averageGrossReturnPct)};}
/** Shared-only SQL reader never consumes private account or rejection fields. */
export async function getOutcomeScorecard(symbol?:string):Promise<OutcomeScorecard>{
 const user=await requireUser();noStore();const empty:OutcomeScorecard={...emptySummary(),unavailable:false,asOf:null,policyVersion:OUTCOME_POLICY_VERSION,similar:null,items:[]};
 if(!OUTCOMES_ENABLED)return{...empty,unavailable:true};
 if(symbol!==undefined&&!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol))return{...empty,unavailable:true};
 try{const r=await adminClient().rpc('outcome_read_scorecard',{p_actor:user.id,p_symbol:symbol??null});if(r.error)throw Error();const d=object(r.data),s=d.similar===null?null:object(d.similar);if(!Array.isArray(d.items)||d.items.length>50)throw Error();return{...summary(d),unavailable:false,asOf:nullableText(d.asOf),policyVersion:text(d.policyVersion),similar:s?{...summary(s),sector:text(s.sector),eventType:text(s.eventType),before:text(s.before)}:null,items:d.items.map(v=>{const x=object(v);return{id:text(x.id),symbol:text(x.symbol),createdAt:text(x.createdAt),status:text(x.status),entryDate:nullableText(x.entryDate),exitDate:nullableText(x.exitDate),grossReturnPct:exactDecimal(x.grossReturnPct)};})};}
 catch{console.error('Stored suggestion outcomes unavailable');return{...empty,unavailable:true};}
}
/** Actor and private account scope are re-derived; no account input is accepted. */
export async function getVetoState():Promise<VetoState>{
 const user=await requireUser();noStore();const empty:VetoState={unavailable:false,asOf:null,buyOnly:true,counts:{completed:0,pending:0,open:0,partial:0,unfilled:0,incomplete:0,unsupportedExit:0,breakEven:0,wins:0,losses:0},netPnl:null,profitableHitRate:null,averageWinLossRatio:null,approved:{closed:0,open:0,partial:0,unfilled:0,netPnl:null,profitableHitRate:null,averageWinLossRatio:null},aiOverlap:{closed:0,netPnl:null},items:[]};
 if(!OUTCOMES_ENABLED)return{...empty,unavailable:true};
 try{const r=await adminClient().rpc('outcome_read_veto',{p_actor:user.id});if(r.error)throw Error();const d=object(r.data),c=object(d.counts),a=object(d.approved),ai=object(d.aiOverlap);if(d.buyOnly!==true||!Array.isArray(d.items)||d.items.length>50)throw Error();return{unavailable:false,asOf:nullableText(d.asOf),buyOnly:true,counts:{completed:metricCount(c.completed),pending:metricCount(c.pending),open:metricCount(c.open),partial:metricCount(c.partial),unfilled:metricCount(c.unfilled),incomplete:metricCount(c.incomplete),unsupportedExit:metricCount(c.unsupportedExit),breakEven:metricCount(c.breakEven),wins:metricCount(c.wins),losses:metricCount(c.losses)},netPnl:exactMinorMoney(d.netPnlMinor),profitableHitRate:exactDecimal(d.profitableHitRate),averageWinLossRatio:exactDecimal(d.averageWinLossRatio),approved:{closed:metricCount(a.closed),open:metricCount(a.open),partial:metricCount(a.partial),unfilled:metricCount(a.unfilled),netPnl:exactMinorMoney(a.netPnlMinor),profitableHitRate:exactDecimal(a.profitableHitRate),averageWinLossRatio:exactDecimal(a.averageWinLossRatio)},aiOverlap:{closed:metricCount(ai.closed),netPnl:exactMinorMoney(ai.netPnlMinor)},items:d.items.map(v=>{const x=object(v);return{id:text(x.id),symbol:text(x.symbol),status:text(x.status),entryDate:nullableText(x.entryDate),exitDate:nullableText(x.exitDate),quantity:exactDecimal(x.quantity),netPnl:exactMinorMoney(x.netPnlMinor)};})};}
 catch{console.error('Private veto outcomes unavailable');return{...empty,unavailable:true};}
}
