import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
export async function readSharedReportPositionsForJob():Promise<Array<{symbol:string;action:'trim'|'sellWatch'|'hold';opportunityId:string;reason:string}>>{
 const db=adminClient();const a=await db.from('paper_accounts').select('id').eq('scope','shared').is('user_id',null).maybeSingle();if(a.error)throw Error('Shared paper inputs unavailable');if(!a.data)return[];
 const r=await db.rpc('paper_shared_report_inputs');if(r.error)throw Error('Shared paper inputs unavailable');return r.data??[];
}
