import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {fetchCompletePages} from '../lib/market/pagination.mjs';
function load(path,deps,globals={}){const js=ts.transpileModule(readFileSync(new URL(`../${path}`,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{console,Date,Map,Set,Number,...globals})(exports,n=>{if(!(n in deps))throw Error(`Unexpected dependency ${n}`);return deps[n]});return exports;}
function newsFixture(){
 let authorized=true,owner=false,tagError=false;const reads=[],held=[];
 const tables={news_sources:[{id:'one',name:'Publisher',source_type:'news',publisher_group:'one',independence_verified:false}],news_clusters:[{id:'cluster',headline:'Real stored headline',latest_published_at:'2026-11-29T11:00:00Z'}],news_articles:[{id:'article',cluster_id:'cluster',headline:'Real stored headline',url:'https://publisher.example/story',source_id:'one',published_at:'2026-11-29T11:00:00Z'}],news_latest_tags:[]};
 const db={from(table){reads.push(table);let result=[...(tables[table]??[])];const q={select(){return q},order(){return q},in(key,values){result=result.filter(r=>values.includes(r[key]));return q},eq(key,value){result=result.filter(r=>r[key]===value);return q},gte(key,value){result=result.filter(r=>r[key]>=value);return q},contains(key,value){result=result.filter(r=>value.every(v=>r[key]?.some(x=>x.symbol===v.symbol)));return q},range:async(start,end)=>({data:result.slice(start,end+1),count:result.length,error:tagError&&table==='news_latest_tags'?Error('database'):null}),then(resolve){return Promise.resolve({data:result,error:null}).then(resolve)}};return q;}};
 db.rpc=async(name,args)=>{
  assert.ok(['news_filtered_clusters','portfolio_news_clusters'].includes(name));reads.push('rpc:'+name);if(name==='portfolio_news_clusters')assert.equal(args.p_actor,'member');
  if(tagError&&(args.p_min_impact!==null||args.p_symbol))return {data:null,error:Error('tags unavailable')};
  const matching=tables.news_clusters.filter(c=>tables.news_articles.some(a=>{
   if(a.cluster_id!==c.id)return false;const source=tables.news_sources.find(s=>s.id===a.source_id);const tag=tables.news_latest_tags.find(t=>t.article_id===a.id);
   const matches=tag?.tickers??a.deterministic_tickers??[];return (name!=='portfolio_news_clusters'||matches.some(t=>held.includes(t.symbol)))&&(!args.p_type||source?.source_type===args.p_type)&&(args.p_min_impact===null||tag?.impact>=args.p_min_impact)&&(!args.p_symbol||matches.some(t=>t.symbol===args.p_symbol));
  })).sort((a,b)=>b.latest_published_at.localeCompare(a.latest_published_at)||a.id.localeCompare(b.id));
  const start=args.p_page*args.p_limit;return {data:matching.slice(start,start+args.p_limit+1).map(row=>name==='portfolio_news_clusters'?{...row,held_symbols:held}:row),error:null};
 };
 const query=load('lib/news/queries.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'@/lib/auth/session':{requireUser:async()=>{if(!authorized)throw Error('login');return{id:'member'}},requireOwner:async()=>{if(!owner)throw Error('owner');return{id:'owner'}}},'next/cache':{unstable_noStore(){}},'@/lib/market/pagination.mjs':{fetchCompletePages}});
 return {query,tables,reads,held,setUnauthorized(){authorized=false},setTagError(){tagError=true}};
}
test('stored headlines remain usable without tags and do not infer independent corroboration',async()=>{const f=newsFixture();const r=await f.query.getNews({limit:5});assert.equal(r.stories.length,1);assert.equal(r.stories[0].headline,'Real stored headline');assert.equal(r.stories[0].tag,null);assert.equal(r.stories[0].scoreEligible,false);assert.equal(r.stories[0].sourceCount,1);assert.equal(r.stories[0].sources[0].name,'Publisher');assert.deepEqual(f.reads,['news_sources','rpc:news_filtered_clusters','news_articles','news_latest_tags']);});
test('tag read failure retains headlines; tag-dependent filters fail visibly',async()=>{const f=newsFixture();f.setTagError();const r=await f.query.getNews();assert.equal(r.stories.length,1);assert.equal(r.analysisUnavailable,true);assert.equal((await f.query.getNews({minImpact:3})).unavailable,true);});
test('reader authorization precedes every privileged query; holdings never reads another user',async()=>{const f=newsFixture();assert.equal((await f.query.getNews({type:'holdings'})).stories.length,0);assert.deepEqual(f.reads,['news_sources','rpc:portfolio_news_clusters']);f.reads.length=0;f.setUnauthorized();await assert.rejects(f.query.getNews(),/login/);assert.equal(f.reads.length,0);await assert.rejects(f.query.getNewsSourceStatus(),/owner/);});
test('tag filters use latest validated tags and exact ticker JSON match',async()=>{const f=newsFixture();f.tables.news_latest_tags.push({id:'tag',article_id:'article',summary:'Our summary',impact:4,why:'Evidence',sentiment:0,tickers:[{symbol:'ZENITHBANK',direction:'neutral'}],created_at:'2026-11-29T12:00:00Z'});assert.equal((await f.query.getNews({symbol:'ZENITHBANK',minImpact:3})).stories.length,1);assert.equal((await f.query.getNews({symbol:'ZENITH',minImpact:3})).stories.length,0);assert.equal((await f.query.getNews({type:'filing'})).stories.length,0);});
test('source ingestion claims before fetch, fences result and records failure without raw detail',async()=>{
 const calls=[];let fail=false;const db={from(){return{select(){return this},eq(){return this},order(){return this},limit:async()=>({data:[{id:'one',failures:0}],error:null})}},async rpc(name,args){calls.push({name,args});return{data:name==='news_claim_source_context'?{token:'token',etag:null,last_modified:null}:name==='news_finish_source_context'?2:true,error:null}}};
 const runner=load('lib/news/ingest.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'./rss.mjs':{downloadFeed:async(source,options)=>{await options.beforeFetch();calls.push({name:'fetch'});if(fail)throw Error('secret body');return{records:[{}],notModified:false,rejected:0,etag:null,lastModified:null}},retryDelay:()=>1800}});
 let r=await runner.runNewsIngestion();assert.equal(r.inserted,2);assert.deepEqual(calls.map(x=>x.name),['news_claim_source_context','news_admit_source','fetch','news_finish_source_context']);
 calls.length=0;fail=true;r=await runner.runNewsIngestion();assert.equal(r.failed,1);assert.equal(calls.at(-1).name,'news_fail_source');assert.doesNotMatch(JSON.stringify(calls),/secret body/);
});
test('scheduler auth and owner refresh origin checks block jobs before execution',async()=>{
 let calls=0,owner=false;const NextResponse={json:(body,init)=>({body,...init}),redirect:(url,status)=>({url:String(url),status})};const deps={'next/server':{NextResponse},'@/lib/market/scheduler-auth.mjs':{isSchedulerAuthorized:()=>false},'@/lib/news/ingest':{runNewsIngestion:async()=>{calls++;return{failed:0}}},'@/lib/auth/session':{requireOwner:async()=>{if(!owner)throw Error('owner')}},'@/lib/auth/supabase':{appOrigin:()=> 'https://ngxwall.vercel.app'}};
 const route=load('app/api/internal/news/route.ts',deps,{process:{env:{}}});assert.equal((await route.GET({headers:new Headers(),nextUrl:{search:''}})).status,401);assert.equal(calls,0);
 const refresh=load('app/api/internal/news/refresh/route.ts',deps,{URL});const request={headers:new Headers({origin:'https://evil.example'}),nextUrl:{search:''},text:async()=>''};await assert.rejects(refresh.POST(request),/owner/);owner=true;assert.equal((await refresh.POST(request)).status,403);assert.equal(calls,0);
});

test('failed admission and claim storage never send an RSS request',async()=>{
 for(const mode of ['claim-error','denied']){
  let sends=0;
  const db={from(){return{select(){return this},eq(){return this},order(){return this},limit:async()=>({data:[{id:'one',failures:0}],error:null})}},async rpc(name){return{data:name==='news_claim_source_context'?{token:'token',etag:null,last_modified:null}:false,error:mode==='claim-error'&&name==='news_claim_source_context'?Error('db'):null}}};
  const runner=load('lib/news/ingest.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'./rss.mjs':{downloadFeed:async(source,options)=>{await options.beforeFetch();sends++;throw Error('should not send')},retryDelay:()=>1800}});
  if(mode==='claim-error')await assert.rejects(runner.runNewsIngestion(),/claim/);else await runner.runNewsIngestion();assert.equal(sends,0);
 }
});

test('mixed clusters display a tag that satisfies impact and exact ticker filters while retaining every source',async()=>{
 const f=newsFixture();
 f.tables.news_sources.push({id:'two',name:'Other publisher',source_type:'news',publisher_group:'two',independence_verified:false});
 f.tables.news_articles.unshift({id:'newer',cluster_id:'cluster',headline:'Real stored headline',url:'https://other.example/story',source_id:'two',published_at:'2026-11-29T11:30:00Z'});
 f.tables.news_latest_tags.push({id:'newer-tag',article_id:'newer',summary:'Unrelated tag',impact:1,why:'Other evidence',sentiment:0,tickers:[{symbol:'ACCESSCORP',direction:'neutral'}],created_at:'2026-11-29T11:40:00Z'}, {id:'matching-tag',article_id:'article',summary:'Matching evidence',impact:5,why:'Matched stock',sentiment:0,tickers:[{symbol:'ZENITHBANK',direction:'neutral'}],created_at:'2026-11-29T11:20:00Z'});
 for(const options of [{minImpact:5},{symbol:'ZENITHBANK'},{minImpact:5,symbol:'ZENITHBANK'}]){
  const result=await f.query.getNews(options);assert.equal(result.stories.length,1);assert.equal(result.stories[0].tag.summary,'Matching evidence');assert.equal(result.stories[0].sourceCount,2);assert.equal(result.stories[0].sources.length,2);
 }
});
test('filtered first page remains available beyond 10000 historical matches without loading historical member IDs',async()=>{
 const f=newsFixture();f.tables.news_clusters=[];f.tables.news_articles=[];f.tables.news_latest_tags=[];
 for(let i=0;i<10020;i++){
  const id=String(i).padStart(5,'0');const published=new Date(Date.parse('2026-11-29T12:00:00Z')-i*1000).toISOString();
  f.tables.news_clusters.push({id,headline:`Headline ${i}`,latest_published_at:published});
  f.tables.news_articles.push({id:`article-${id}`,cluster_id:id,headline:`Headline ${i}`,url:`https://publisher.example/${id}`,source_id:'one',published_at:published});
  f.tables.news_latest_tags.push({id:`tag-${id}`,article_id:`article-${id}`,summary:'Matched headline',impact:5,why:'Evidence',sentiment:0,tickers:[{symbol:'ZENITHBANK',direction:'neutral'}],created_at:published});
 }
 const result=await f.query.getNews({type:'news',minImpact:5,symbol:'ZENITHBANK',limit:50});assert.equal(result.unavailable,false);assert.equal(result.stories.length,50);assert.equal(result.hasMore,true);assert.equal(result.stories[0].id,'00000');
 assert.deepEqual(f.reads,['news_sources','rpc:news_filtered_clusters','news_articles','news_latest_tags']);
 assert.equal((await f.query.getNews({page:9999})).unavailable,true);
});

test('a cluster losing its qualifying tag between pagination and projection is omitted from filtered results',async()=>{
 const f=newsFixture();let tagReads=0;
 const matching={id:'tag',article_id:'article',summary:'Matching',impact:5,why:'Evidence',sentiment:0,tickers:[{symbol:'ZENITHBANK',direction:'neutral'}],created_at:'2026-11-29T12:00:00Z'};
 Object.defineProperty(f.tables,'news_latest_tags',{get(){return tagReads++===0?[matching]:[]}});
 const result=await f.query.getNews({symbol:'ZENITHBANK',minImpact:5});assert.equal(result.unavailable,false);assert.equal(result.stories.length,0);
});


test('ingestion uses claim-returned validators after the one-time format transition',async()=>{
 let effective,sends=0;const db={from(){return{select(){return this},eq(){return this},order(){return this},limit:async()=>({data:[{id:'one',failures:0,etag:'old-before-claim',last_modified:'old-time'}],error:null})}},async rpc(name){return{data:name==='news_claim_source_context'?{token:'token',etag:null,last_modified:null}:name==='news_finish_source_context'?0:true,error:null}}};
 const runner=load('lib/news/ingest.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'./rss.mjs':{downloadFeed:async(source,options)=>{effective=source;await options.beforeFetch();sends++;return{records:[],notModified:false,rejected:0,etag:'new',lastModified:null}},retryDelay:()=>1800}});
 await runner.runNewsIngestion();assert.equal(effective.etag,null);assert.equal(effective.last_modified,null);assert.equal(sends,1);
});

test('held-news projection uses authenticated held symbols and validated matching tags',async()=>{const f=newsFixture();f.held.push('ZENITHBANK');f.tables.news_latest_tags.push({id:'held-tag',article_id:'article',summary:'Held evidence',impact:4,why:'Why',sentiment:0,sectors:[],event_type:'other',tickers:[{symbol:'ZENITHBANK',direction:'neutral'}],created_at:'2026-11-29T12:00Z'});const r=await f.query.getNews({type:'holdings'});assert.equal(r.stories.length,1);assert.equal(r.stories[0].tag.summary,'Held evidence');assert.ok(f.reads.includes('rpc:portfolio_news_clusters'));f.held.length=0;assert.equal((await f.query.getNews({type:'holdings'})).stories.length,0);});

test('untagged articles can be found by deterministic issuer without fabricating analysis',async()=>{const f=newsFixture();f.tables.news_articles[0].deterministic_tickers=[{symbol:'ZENITHBANK',direction:'neutral'}];const found=await f.query.getNews({symbol:'ZENITHBANK'});assert.equal(found.stories.length,1);assert.equal(found.stories[0].tag,null);assert.equal((await f.query.getNews({symbol:'ZENITHBANK',minImpact:3})).stories.length,0);f.held.push('ZENITHBANK');const held=await f.query.getNews({type:'holdings'});assert.equal(held.stories.length,1);assert.equal(held.stories[0].tag,null);});
