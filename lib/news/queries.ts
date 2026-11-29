import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { requireOwner, requireUser } from '@/lib/auth/session';
import { unstable_noStore as noStore } from 'next/cache';
import { fetchCompletePages } from '@/lib/market/pagination.mjs';
export type NewsTag={summary:string;impact:number;why:string;sentiment:number;tickers:Array<{symbol:string;direction:'up'|'down'|'neutral'}>};
export type NewsStory={id:string;headline:string;publishedAt:string;sources:Array<{name:string;url:string;type:string}>;tag:NewsTag|null;sourceCount:number;independentSourceCount:number;scoreEligible:boolean};
export type NewsResult={stories:NewsStory[];hasMore:boolean;unavailable:boolean;analysisUnavailable?:boolean};
type Options={type?:string;minImpact?:number;page?:number;symbol?:string;limit?:number};
/** Reader paths query stored text only; they never call adapters or models. */
export async function getNews(options:Options={}):Promise<NewsResult>{
 await requireUser();noStore();
 const empty:NewsResult={stories:[],hasMore:false,unavailable:false};
 if(options.type==='holdings')return empty;
 const type=['news','filing','macro','world','social'].includes(options.type??'')?options.type:null;
 const impact=Number.isInteger(options.minImpact)&&options.minImpact!>=1&&options.minImpact!<=5?options.minImpact:null;
 const symbol=options.symbol&&/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(options.symbol)?options.symbol:null;
 if(options.symbol&&!symbol)return empty;
 const page=Number.isInteger(options.page)&&options.page!>=0&&options.page!<=1000?options.page!:0;
 const limit=Number.isInteger(options.limit)&&options.limit!>0?Math.min(options.limit!,50):50;
 try{
  const db=adminClient();
  const sources=await db.from('news_sources').select('id,name,source_type,publisher_group,independence_verified');
  if(sources.error)throw Error('News sources unavailable');
  let eligibleIds:string[]|null=null;
  if(impact!==null||symbol){
   const tags=await fetchCompletePages((start,end)=>{let q=db.from('news_latest_tags').select('article_id',{count:'exact'});if(impact!==null)q=q.gte('impact',impact);if(symbol)q=q.contains('tickers',[{symbol}]);return q.order('article_id').range(start,end);},{maxRows:10000});
   if(!tags)throw Error('News filters unavailable');eligibleIds=[...new Set(tags.map(t=>t.article_id))];if(!eligibleIds.length)return empty;
  }
  let clusterIds:string[]|null=null;
  if(type||eligibleIds){
   const sourceIds=(sources.data??[]).filter(s=>!type||s.source_type===type).map(s=>s.id);if(type&&!sourceIds.length)return empty;
   const matches=await fetchCompletePages((start,end)=>{let q=db.from('news_articles').select('cluster_id',{count:'exact'});if(type)q=q.in('source_id',sourceIds);if(eligibleIds)q=q.in('id',eligibleIds);return q.order('id').range(start,end);},{maxRows:10000});
   if(!matches)throw Error('News filters unavailable');clusterIds=[...new Set(matches.map(m=>m.cluster_id))];if(!clusterIds.length)return empty;
  }
  let q=db.from('news_clusters').select('id,headline,latest_published_at').order('latest_published_at',{ascending:false}).order('id');
  if(clusterIds)q=q.in('id',clusterIds);
  const clusters=await q.range(page*limit,page*limit+limit);
  if(clusters.error)throw Error('News unavailable');
  const selected=(clusters.data??[]).slice(0,limit);if(!selected.length)return empty;
  const articles=await fetchCompletePages((start,end)=>db.from('news_articles').select('id,source_id,cluster_id,headline,url,published_at',{count:'exact'}).in('cluster_id',selected.map(c=>c.id)).order('published_at',{ascending:false}).order('id').range(start,end),{maxRows:10000});
  if(!articles)throw Error('News provenance unavailable');
  const tags=await fetchCompletePages((start,end)=>db.from('news_latest_tags').select('article_id,summary,impact,why,sentiment,tickers,created_at',{count:'exact'}).in('article_id',articles.map(a=>a.id)).order('created_at',{ascending:false}).order('id').range(start,end),{maxRows:10000});
  const analysisUnavailable=!tags;
  if(analysisUnavailable)console.error('Stored news analysis unavailable');
  const storyTags=new Map();for(const tag of tags??[])if(!storyTags.has(tag.article_id))storyTags.set(tag.article_id,tag);
  const sourceMap=new Map((sources.data??[]).map(s=>[s.id,s]));
  const stories:NewsStory[]=selected.flatMap(cluster=>{
   const members=articles.filter(a=>a.cluster_id===cluster.id);if(!members.length)return [];
   const provenance=members.flatMap(a=>{const source=sourceMap.get(a.source_id);return source?[{name:source.name,url:a.url,type:source.source_type}]:[];});
   const groups=new Set(members.flatMap(a=>{const s=sourceMap.get(a.source_id);return s?.independence_verified?[s.publisher_group]:[]}));
   const tagRow=members.map(a=>storyTags.get(a.id)).find(Boolean);
   const tag:NewsTag|null=tagRow?{summary:tagRow.summary,impact:tagRow.impact,why:tagRow.why,sentiment:Number(tagRow.sentiment),tickers:tagRow.tickers}:null;
   return [{id:cluster.id,headline:cluster.headline,publishedAt:cluster.latest_published_at,sources:provenance,tag,sourceCount:new Set(members.map(a=>a.source_id)).size,independentSourceCount:groups.size,scoreEligible:groups.size>=2&&members.some(a=>sourceMap.get(a.source_id)?.source_type!=='social')}];
  });
  return {stories,hasMore:(clusters.data?.length??0)>limit,unavailable:false,analysisUnavailable};
 }catch{console.error('Stored news unavailable');return {...empty,unavailable:true};}
}
export async function getNewsSourceStatus(){
 await requireOwner();noStore();
 try{const r=await adminClient().from('news_sources').select('id,name,enabled,readiness,readiness_note,last_success_at,last_failure_at,next_poll_at,last_item_count,last_rejected_count').order('name');if(r.error)throw r.error;return {sources:r.data??[],unavailable:false};}
 catch{console.error('News setup unavailable');return {sources:[],unavailable:true};}
}
export async function setNewsSourceEnabled(id:string,enabled:boolean){
 const owner=await requireOwner();
 if(!/^[a-z][a-z0-9_]{0,39}$/.test(id)||typeof enabled!=='boolean')throw Error('Invalid source action');
 const r=await adminClient().rpc('news_set_source_enabled',{p_actor:owner.id,p_source:id,p_enabled:enabled});
 if(r.error||r.data!==true)throw Error('Source update unavailable');
}
