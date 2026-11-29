import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { downloadFeed, retryDelay } from './rss.mjs';
/** One bounded pass over due source claims. Reader requests never import this module. */
export async function runNewsIngestion(){
 const db=adminClient();
 const r=await db.from('news_sources').select('id,feed_url,feed_hosts,article_hosts,etag,last_modified,failures').eq('enabled',true).eq('readiness','ready').order('id').limit(10);
 if(r.error)throw Error('News sources unavailable');
 let inserted=0,failed=0,processed=0;
 const started=Date.now();
 for(const source of r.data??[]){
  if(Date.now()-started>35_000)break;
  const claim=await db.rpc('news_claim_source_context',{p_source:source.id});if(claim.error)throw Error('News claim unavailable');if(!claim.data)continue;
  const granted=claim.data as {token?:unknown;etag?:unknown;last_modified?:unknown};
  if(typeof granted.token!=='string'||(granted.etag!==null&&typeof granted.etag!=='string')||(granted.last_modified!==null&&typeof granted.last_modified!=='string'))throw Error('News claim unavailable');
  const token=granted.token;
  // The claim atomically applies the one-time context-format validator reset.
  // Never reuse validators selected before that transition/source lease.
  const effective={...source,etag:granted.etag as string|null,last_modified:granted.last_modified as string|null};
  try{
   const result=await downloadFeed(effective,{beforeFetch:async()=>{
    const admitted=await db.rpc('news_admit_source',{p_source:source.id,p_token:token});if(admitted.error||admitted.data!==true)throw Error('News source not admitted');
   }});
   const completed=await db.rpc('news_finish_source_context',{p_source:source.id,p_token:token,p_records:result.records,p_not_modified:result.notModified,p_etag:result.etag,p_last_modified:result.lastModified,p_rejected:result.rejected});
   if(completed.error)throw Error('News result unavailable');inserted+=Number(completed.data);processed++;
  }catch(error){
   failed++;
   const retryAfter=error&&typeof error==='object'&&'retryAfter'in error&&typeof error.retryAfter==='string'?error.retryAfter:null;
   const result=await db.rpc('news_fail_source',{p_source:source.id,p_token:token,p_delay:retryDelay(source.failures,retryAfter)});
   if(result.error)console.error('News failure status unavailable');
  }
 }
 return {inserted,processed,failed};
}
