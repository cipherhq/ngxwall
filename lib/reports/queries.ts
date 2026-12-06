import 'server-only';
import {requireUser} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {unstable_noStore as noStore} from 'next/cache';
import {reportConfig} from '@/lib/llm/policy.mjs';
import {validateReport,type ReportContent,type ReportSource,type ReportSnapshot} from './policy.mjs';
import {renderGroundedReport} from './grounded-report.mjs';
export type {ReportContent,ReportSource,Claim,StockClaim} from './policy.mjs';
export type ForecastReport={id:string;createdAt:string;trigger:string;cutoff:string;provider:string;model:string;policyVersion:string;sourceCount:number;content:ReportContent;sources:ReportSource[];facts:ReportSnapshot['signals'];gaps?:string[]};
export type ForecastState={latest:ForecastReport|null;history:ForecastReport[];unavailable:boolean;owner:boolean;reason:string};
export async function getForecastState():Promise<ForecastState>{
 const user=await requireUser();noStore();const failure:ForecastState={latest:null,history:[],unavailable:true,owner:user.role==='owner',reason:'Stored Forecast reports are unavailable.'};
 try{const db=adminClient();const [reports,settings,job]=await Promise.all([db.from('forecast_reports').select('*').order('created_at',{ascending:false}).limit(20),db.from('llm_settings').select('safety_paused').eq('id',true).single(),db.from('forecast_job_status').select('reason').eq('id',true).maybeSingle()]);if(reports.error||settings.error||job.error)return failure;
 const history=(reports.data??[]).map(r=>{const snapshot=r.snapshot as ReportSnapshot;const content=r.policy_version==='grounded-report-v2'&&snapshot.reportPolicy==='grounded-report-v2'?renderGroundedReport(snapshot,r.content):r.policy_version==='cited-report-v1'&&!snapshot.reportPolicy?validateReport(r.content,snapshot):null;if(!content)throw Error('Unsupported report policy');return {id:r.id,createdAt:r.created_at,trigger:r.trigger,cutoff:snapshot.cutoff,provider:r.provider,model:r.model,policyVersion:r.policy_version,sourceCount:snapshot.sources.length,content,sources:snapshot.sources,facts:snapshot.signals,gaps:snapshot.gaps};});
 const reason=settings.data.safety_paused?'Report and tagging jobs are paused pending verified usage reconciliation.':!reportConfig(process.env)?'Report model configuration or verified pricing is unavailable.':job.data?.reason??'No stored report yet. Qualified material evidence is required.';
 return {latest:history[0]??null,history,unavailable:false,owner:user.role==='owner',reason};
 }catch{return failure;}
}
