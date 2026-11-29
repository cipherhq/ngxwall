import 'server-only';
import {requireOwner} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {config} from './policy.mjs';
export type TaggingStatus={unavailable:boolean;configured:boolean;paused:boolean;reason:string;capMicro:number;committedMicro:number;reservedMicro:number;uncertain:Array<{id:string;provider:string;model:string;maximumMicro:number}>};
export async function getTaggingStatus():Promise<TaggingStatus>{
 await requireOwner();
 const configured=Boolean(config(process.env));
 try{
  const db=adminClient(),day=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const [s,d,u]=await Promise.all([
   db.from('llm_settings').select('daily_cap_micro,safety_paused').eq('id',true).single(),
   db.from('llm_days').select('committed_micro,reserved_micro,paused').eq('wat_day',day).maybeSingle(),
   db.from('llm_reservations').select('id,provider,model,maximum_micro').eq('state','uncertain').order('started_at').limit(20),
  ]);
  if(s.error||d.error||u.error)throw Error('Budget unavailable');
  const paused=!configured||s.data.safety_paused||d.data?.paused===true;
  return {unavailable:false,configured,paused,reason:!configured?'LLM configuration or verified pricing is missing. Headlines remain available.':s.data.safety_paused?'Usage reconciliation is required before tagging resumes.':d.data?.paused?'Daily LLM budget paused.':'Tagging is ready.',capMicro:Number(s.data.daily_cap_micro),committedMicro:Number(d.data?.committed_micro??0),reservedMicro:Number(d.data?.reserved_micro??0),uncertain:(u.data??[]).map(r=>({id:r.id,provider:r.provider,model:r.model,maximumMicro:Number(r.maximum_micro)}))};
 }catch{console.error('LLM budget status unavailable');return {unavailable:true,configured,paused:true,reason:'LLM budget status is temporarily unavailable.',capMicro:3000000,committedMicro:0,reservedMicro:0,uncertain:[]};}
}
