import {ngxFailureDiagnostic,ngxFailureStage} from '@/lib/market/failure-diagnostic.mjs';
import 'server-only';
import {adminClient} from '@/lib/auth/supabase';
import {importOfficialEod,NgxDeferredError} from '@/lib/market/official';
import {downloadNgxPdf} from '@/lib/market/download.mjs';
import {documentCacheForPermit} from '@/lib/market/document-cache';
import {withNgxRequestPermit} from '@/lib/market/request-permit';
import {extractOfficialPages,officialSummaryText} from '@/lib/market/official-document';
import {parseNgxCoverpage} from './parsers.mjs';
import {createHash} from 'node:crypto';
import {loadDailyDocument,markDailyDocument} from '@/lib/market/daily-documents';
import {watDate} from '@/lib/market/validation.mjs';
export function coverpageUrl(date:string):string {if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(`${date}T00:00:00Z`).toISOString().slice(0,10)!==date)throw Error('Invalid index date');return `https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20${date.slice(8)}-${date.slice(5,7)}-${date.slice(0,4)}.pdf`;}
/** One shared daily slot, with independently durable successful documents.
 * Manual historical price imports intentionally do not call this adapter. */
export async function importDailyBundle(date:string,slot:string,token:string,publicationRequired=false):Promise<number|'no_session'>{
 const db=adminClient();
 const [source,bundle]=await Promise.all([db.from('strip_sources').select('enabled,stopped').eq('id','ngx').single(),db.from('market_strip_bundles').select('prices_complete,indices_complete').eq('trade_date',date).maybeSingle()]);
 if(source.error||bundle.error)throw Error('Daily strip state unavailable');
 let enabled=source.data.enabled&&!source.data.stopped;
 let count=0,pricesComplete=bundle.data?.prices_complete===true;
 if(!bundle.data?.prices_complete){
  try{const result=await importOfficialEod(date,slot,token,false,true,publicationRequired);if(result==='no_session')return result;count=result;pricesComplete=true;}
  catch(error){if(!enabled||error instanceof NgxDeferredError)throw error;const d=ngxFailureDiagnostic(error);const failed=await db.rpc('market_bundle_price_failed_diagnosed',{p_date:date,p_slot:slot,p_token:token,p_stage:ngxFailureStage(error),p_reason:d.httpStatus===null?d.category:`${d.category} ${d.httpStatus}`});if(failed.error||failed.data!==true)throw Error('Price failure state unavailable');}
 }
 try{
 const collection=await db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle();
 if(collection.error||!collection.data)throw Error('Collection state unavailable');
 const current=await db.from('strip_sources').select('enabled,stopped').eq('id','ngx').single();
 if(current.error)throw Error('Index setting unavailable');
 enabled=current.data.enabled&&!current.data.stopped;
 // A source enabled only after price-only completion waits for its next
 // authorized daily bundle; a successful slot cannot be reopened.
 const claim=await db.from('market_scheduler_claims').select('status').eq('market','NGX').eq('trade_date',date).eq('slot',slot).eq('lease_token',token).maybeSingle();
 if(claim.error)throw Error('Bundle status unavailable');
 if(claim.data?.status==='success')return count;
 if(!enabled||!collection.data.enabled){const done=await db.rpc('market_finish_price_only_bundle',{p_date:date,p_slot:slot,p_token:token});if(done.error||done.data!==true)throw Error('Price bundle completion unavailable');return count;}
 if(bundle.data?.indices_complete){const done=await db.rpc('strip_finish_ngx',{p_date:date,p_slot:slot,p_token:token,p_records:null,p_sha:null});if(done.error||done.data!==true)throw Error('Bundle completion unavailable');return count;}
 if(date!==watDate()){
  // A resumed bundle may outlive its collection date. Retire only the index
  // work under the current claim fence; committed price evidence stays intact.
  const expired=await db.rpc('strip_finish_ngx',{p_date:date,p_slot:slot,p_token:token,p_records:[],p_sha:null,p_error:'fetch_failed'});
  if(expired.error||expired.data!==true)throw Error('Expired index completion rejected');
  return count;
 }
 const checkpoint=await db.rpc('market_checkpoint_daily',{p_date:date,p_slot:slot,p_token:token,p_sha:null});
 if(checkpoint.error||checkpoint.data!==true)throw Error('Index continuation rejected');
 let category='fetch_failed',parsed=false;
 try{
  const downloaded=await loadDailyDocument(date,'coverpage');
  const body=downloaded?.body??await withNgxRequestPermit(date,slot,token,permit=>downloadNgxPdf(coverpageUrl(date),undefined,undefined,documentCacheForPermit(permit)));
  category='invalid_document';
  const records=parseNgxCoverpage(officialSummaryText(await extractOfficialPages(body)),date);
  parsed=true;
  await markDailyDocument(date,slot,token,'coverpage','validated');
  const done=await db.rpc('strip_finish_ngx',{p_date:date,p_slot:slot,p_token:token,p_records:records,p_sha:createHash('sha256').update(body).digest('hex')});
  if(done.error||done.data!==true)throw Error('Index completion rejected');
 }catch(error){
  if(error instanceof Error&&error.message==='NGX request not admitted'){
   const prior=await db.from('market_ngx_request_history').select('id').eq('kind','daily').eq('trade_date',date).eq('slot',slot).eq('document','coverpage').limit(1);
   if(!prior.error&&!prior.data?.length)throw new NgxDeferredError('NGX indices deferred');
  }
  if(category==='invalid_document'&&!parsed)await markDailyDocument(date,slot,token,'coverpage','failed');
  const failed=await db.rpc('strip_finish_ngx',{p_date:date,p_slot:slot,p_token:token,p_records:[],p_sha:null,p_error:category});
  if(failed.error||failed.data!==true)throw Error('Index failure state unavailable');
 }
 return count;
 }catch(error){
  if(pricesComplete){const closed=await db.rpc('market_finish_price_only_bundle',{p_date:date,p_slot:slot,p_token:token});if(!closed.error&&closed.data===true)return count;throw new NgxDeferredError('NGX index completion deferred');}
  throw error;
 }
}
