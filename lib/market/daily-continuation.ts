import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {NgxDeferredError,importOfficialEod} from './official';
import {importDailyBundle} from '@/lib/market-strip/ngx-bundle';
import {emitAlert} from '@/lib/alerts';
import {officialSummaryUrl} from './official-parser.mjs';
import {ngxFailureDiagnostic,ngxFailureStage} from './failure-diagnostic.mjs';

/** Trusted dispatch may resume due daily work without consuming another slot.
 * Database time and rotating fences ensure the original invocation has ended. */
export async function resumeDailyNgx(deadlineAt?:number):Promise<boolean> {
 const db=adminClient();
 const claim=await db.rpc('market_claim_daily_continuation');
 if(claim.error) throw new Error('Daily continuation unavailable');
 const row=Array.isArray(claim.data)?claim.data[0]:null;
 if(!row) return startPublishedImport(deadlineAt);
 try {
  const result=row.slot==='dec1-recovery'?await importOfficialEod(row.trade_date,row.slot,row.token,false,false,true,deadlineAt):row.publication_required?await importDailyBundle(row.trade_date,row.slot,row.token,true):await importDailyBundle(row.trade_date,row.slot,row.token);
  if(result==='no_session') {
   const done=await db.rpc('market_finish_scheduler_slot',{p_trade_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_status:'no_session',p_source_url:officialSummaryUrl(row.trade_date)});
   if(done.error || done.data!==true) throw new Error('Daily completion rejected');
  }
 } catch(error) {
  if(error instanceof NgxDeferredError) return true;
  const diagnostic=ngxFailureDiagnostic(error);
  const reason=diagnostic.httpStatus===null?diagnostic.category:`${diagnostic.category} ${diagnostic.httpStatus}`;
  const done=await db.rpc('market_finish_scheduler_slot_diagnosed',{p_trade_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_source_url:officialSummaryUrl(row.trade_date),p_stage:ngxFailureStage(error),p_reason:reason});
  if(done.error || done.data!==true) throw new Error('Daily completion unavailable');
  await emitAlert({kind:'price_import_failed',detail:'The latest NGX price import failed.'});
 }
 return true;
}

/** A sealed positive current-slot listing allocates one original PDF credit.
 * The fixed Dec1 exception is price-only; exhausted indices stay unavailable. */
async function startPublishedImport(deadlineAt?:number):Promise<boolean>{
 const db=adminClient(),claim=await db.rpc('market_claim_published_import');
 if(claim.error)throw Error('Published import claim unavailable');
 const row=Array.isArray(claim.data)&&claim.data.length===1?claim.data[0]:null;
 if(!row)return false;
 try{
  const result=row.recovery?await importOfficialEod(row.trade_date,row.slot,row.token,false,false,true,deadlineAt):await importDailyBundle(row.trade_date,row.slot,row.token,true);
  if(result==='no_session'){
   const done=await db.rpc('market_finish_scheduler_slot',{p_trade_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_status:'no_session',p_source_url:officialSummaryUrl(row.trade_date)});
   if(done.error||done.data!==true)throw Error('Published completion unavailable');
  }
 }catch(error){
  if(error instanceof NgxDeferredError)return true;
  const diagnostic=ngxFailureDiagnostic(error);
  const reason=diagnostic.httpStatus===null?diagnostic.category:`${diagnostic.category} ${diagnostic.httpStatus}`;
  const done=await db.rpc('market_finish_scheduler_slot_diagnosed',{p_trade_date:row.trade_date,p_slot:row.slot,p_token:row.token,p_source_url:officialSummaryUrl(row.trade_date),p_stage:ngxFailureStage(error),p_reason:reason});
  if(done.error||done.data!==true)throw Error('Published failure completion unavailable');
  await emitAlert({kind:'price_import_failed',detail:'The latest NGX price import failed.'});
 }
 return true;
}
