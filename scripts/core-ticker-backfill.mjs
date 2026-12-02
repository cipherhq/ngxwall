import {readFile,writeFile} from 'node:fs/promises';
import {matchArticleTickers,reconcileArticleTickers} from '../lib/llm/ticker-match.mjs';

// Offline plan only: callers obtain a consistent database snapshot and submit
// its bounded result through news_backfill_deterministic_tickers. No LLM calls.
export function makeBackfillPlan(snapshot){
 if(!snapshot||!Array.isArray(snapshot.instruments)||!Array.isArray(snapshot.tags)||!Number.isFinite(Date.parse(snapshot.asOf)))throw Error('Invalid snapshot');
 const since=Date.parse(snapshot.asOf)-7*86400000;
 const rows=[],sample=[];let beforeAll=0,afterAll=0,totalAll=0,beforeRelevant=0,afterRelevant=0,totalRelevant=0;
 for(const row of snapshot.tags){
  if(!row||typeof row.id!=='string'||typeof row.headline!=='string'||!Array.isArray(row.tickers)||!Number.isFinite(Date.parse(row.created_at)))throw Error('Invalid tag snapshot');
  const article={headline:row.headline,excerpt:row.excerpt};
  const mentioned=matchArticleTickers(article,snapshot.instruments);
  const corrected=reconcileArticleTickers(article,snapshot.instruments,row.tickers);
  rows.push({id:row.id,tickers:corrected});
  if(Date.parse(row.created_at)>=since&&Date.parse(row.created_at)<=Date.parse(snapshot.asOf)){
   totalAll++;if(row.tickers.length)beforeAll++;if(corrected.length)afterAll++;
   if(!['macro','other'].includes(row.event_type)||mentioned.length>0){totalRelevant++;if(row.tickers.length)beforeRelevant++;if(corrected.length)afterRelevant++;}
  }
  if(corrected.length&&sample.length<10)sample.push({article_id:row.article_id,headline:row.headline,url:row.url,tickers:corrected.map(x=>x.symbol)});
 }
 const articleRows=(snapshot.articles??[]).map(article=>{if(!article||typeof article.id!=='string'||typeof article.headline!=='string')throw Error('Invalid article snapshot');return {id:article.id,tickers:matchArticleTickers(article,snapshot.instruments).slice(0,12).map(symbol=>({symbol,direction:'neutral'}))};});
 return {articleRows,asOf:snapshot.asOf,metrics:{all:{total:totalAll,before:beforeAll,after:afterAll},companyRelevant:{total:totalRelevant,before:beforeRelevant,after:afterRelevant}},samples:sample,rows};
}
if(process.argv[1]&&import.meta.url===new URL('file://'+process.argv[1]).href){
 if(process.argv.length!==4)throw Error('Usage: node scripts/core-ticker-backfill.mjs input.json plan.json');
 const snapshot=JSON.parse(await readFile(process.argv[2],'utf8'));
 await writeFile(process.argv[3],JSON.stringify(makeBackfillPlan(snapshot))+'\n',{mode:0o600});
}
