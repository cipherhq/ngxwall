import 'server-only';
import { adminClient } from '@/lib/auth/supabase';
import { requireOwner, requireUser } from '@/lib/auth/session';
import { unstable_noStore as noStore } from 'next/cache';
import { fetchCompletePages } from '@/lib/market/pagination.mjs';
export type NewsTag={summary:string;impact:number;why:string;sentiment:number;sectors:string[];eventType:string;tickers:Array<{symbol:string;direction:'up'|'down'|'neutral'}>};
export type NewsStory={id:string;headline:string;publishedAt:string;sources:Array<{name:string;url:string;type:string}>;tag:NewsTag|null;sourceCount:number;independentSourceCount:number;scoreEligible:boolean};
export type NewsResult={stories:NewsStory[];hasMore:boolean;unavailable:boolean;analysisUnavailable?:boolean};
type Options={type?:string;minImpact?:number;page?:number;symbol?:string;limit?:number};
/** Reader paths query stored text only; they never call adapters or models. */
export async function getNews(options:Options={}):Promise<NewsResult>{
 const user=await requireUser();noStore();
 const empty:NewsResult={stories:[],hasMore:false,unavailable:false};
 const holdings=options.type==='holdings';
 const type=['news','filing','macro','world','social'].includes(options.type??'')?options.type:null;
 const impact=Number.isInteger(options.minImpact)&&options.minImpact!>=1&&options.minImpact!<=5?options.minImpact!:null;
 const symbol=options.symbol&&/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(options.symbol)?options.symbol:null;
 if(options.symbol&&!symbol)return empty;
 if(options.page!==undefined&&(!Number.isInteger(options.page)||options.page<0||options.page>9998))return {...empty,unavailable:true};
 const page=options.page??0;
 const limit=Number.isInteger(options.limit)&&options.limit!>0?Math.min(options.limit!,50):50;
 try{
  const db=adminClient();
  const sources=await db.from('news_sources').select('id,name,source_type,publisher_group,independence_verified');
  if(sources.error)throw Error('News sources unavailable');
  const clusters=holdings?await db.rpc('portfolio_news_clusters',{p_actor:user.id,p_min_impact:impact,p_page:page,p_limit:limit}):await db.rpc('news_filtered_clusters',{p_type:type,p_min_impact:impact,p_symbol:symbol,p_page:page,p_limit:limit});
  if(clusters.error)throw Error('News unavailable');
  const clusterRows=(clusters.data??[]) as Array<{id:string;headline:string;latest_published_at:string;held_symbols?:string[]}>;
  if(page===9998&&clusterRows.length>limit)return {...empty,unavailable:true};
  const selected=clusterRows.slice(0,limit);if(!selected.length)return empty;
  const articles=await fetchCompletePages((start,end)=>db.from('news_articles').select('id,source_id,cluster_id,headline,url,published_at,deterministic_tickers,reviewed_ticker_additions',{count:'exact'}).in('cluster_id',selected.map(c=>c.id)).order('published_at',{ascending:false}).order('id').range(start,end),{maxRows:10000});
  if(!articles)throw Error('News provenance unavailable');
  const tags=await fetchCompletePages((start,end)=>db.from('news_latest_tags').select('article_id,summary,impact,why,sentiment,sectors,event_type,tickers,created_at',{count:'exact'}).in('article_id',articles.map(a=>a.id)).order('created_at',{ascending:false}).order('id').range(start,end),{maxRows:10000});
  const analysisUnavailable=!tags;
  if(analysisUnavailable){
   console.error('Stored news analysis unavailable');
   if(impact!==null||symbol||holdings)throw Error('Filtered news analysis unavailable');
  }
  const storyTags=new Map();for(const tag of tags??[])if(!storyTags.has(tag.article_id))storyTags.set(tag.article_id,tag);
  const sourceMap=new Map((sources.data??[]).map(s=>[s.id,s]));
  const stories:NewsStory[]=selected.flatMap(cluster=>{
   const members=articles.filter(a=>a.cluster_id===cluster.id);if(!members.length)return [];
   const held=new Set(cluster.held_symbols??[]);
   const provenance=members.flatMap(a=>{const source=sourceMap.get(a.source_id);return source?[{name:source.name,url:a.url,type:source.source_type}]:[];});
   const groups=new Set(members.flatMap(a=>{const s=sourceMap.get(a.source_id);return s?.independence_verified?[s.publisher_group]:[]}));
   // A cluster can include several independently tagged publisher articles.
   // Show the evidence that actually satisfies the active filters, while
   // preserving every source attribution in the cluster.
   const tagRow=members.flatMap(article=>{
    const candidate=storyTags.get(article.id);
    if(!candidate||(type&&sourceMap.get(article.source_id)?.source_type!==type)||(impact!==null&&candidate.impact<impact)||(symbol&&!candidate.tickers.some((ticker:{symbol:string})=>ticker.symbol===symbol))||(holdings&&!candidate.tickers.some((ticker:{symbol:string})=>held.has(ticker.symbol))))return [];
    return [candidate];
   })[0];
   // A newer tag can arrive between the page RPC and this projection. Never
   // show an unqualified/pending card inside a tag-filtered result.
   // Untagged articles may have an independently derived issuer match. This
   // permits symbol/holdings filtering without inventing a model analysis.
   const untaggedMatch=impact===null&&members.some(article=>{
    if(storyTags.has(article.id)||(type&&sourceMap.get(article.source_id)?.source_type!==type)||!Array.isArray(article.deterministic_tickers))return false;
    return [...article.deterministic_tickers,...(Array.isArray(article.reviewed_ticker_additions)?article.reviewed_ticker_additions:[])].some((ticker:{symbol:string})=>symbol?ticker.symbol===symbol:holdings&&held.has(ticker.symbol));
   });
   if((impact!==null||symbol||holdings)&&!tagRow&&!untaggedMatch)return [];
   const tag:NewsTag|null=tagRow?{summary:tagRow.summary,impact:tagRow.impact,why:tagRow.why,sentiment:Number(tagRow.sentiment),sectors:tagRow.sectors??[],eventType:tagRow.event_type??'other',tickers:tagRow.tickers}:null;
   return [{id:cluster.id,headline:cluster.headline,publishedAt:cluster.latest_published_at,sources:provenance,tag,sourceCount:new Set(members.map(a=>a.source_id)).size,independentSourceCount:groups.size,scoreEligible:groups.size>=2&&members.some(a=>sourceMap.get(a.source_id)?.source_type!=='social')}];
  });
  return {stories,hasMore:clusterRows.length>limit,unavailable:false,analysisUnavailable};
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
