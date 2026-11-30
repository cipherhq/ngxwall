import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {runInNewContext} from 'node:vm';import ts from 'typescript';import React from 'react';import * as jsx from 'react/jsx-runtime';import {renderToStaticMarkup} from 'react-dom/server';
const quality={unavailable:false,started:true,version:'rss-context-v2',cutoff:'2026-11-29T15:00:00Z',totalArticles:10,totalStories:8,attempted:10,remaining:0,valid:9,invalid:0,uncertain:0,inFlight:1,completed:false,contextArticles:7,contextUsedArticles:7,beforeTagged:10,afterTagged:10,pending:0,beforeSectors:0,beforeTickers:2,afterSectors:6,afterTickers:4,beforeSectorStories:0,beforeTickerStories:2,afterSectorStories:5,afterTickerStories:3};
const tagging={unavailable:false,configured:true,paused:false,reason:'Tagging ready.',taggingModel:'claude-haiku-5-5',reportModel:'claude-sonnet-5-5',environmentCapMicro:3000000,capMicro:3000000,committedMicro:10000,reservedMicro:0,uncertain:[]};
function fixture({q=quality,t=tagging,owner=true}={}){
 const code=ts.transpileModule(readFileSync(new URL('../app/(protected)/news/setup/page.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 const deps={'react/jsx-runtime':jsx,'@/components/market-ui':{Card:({title,children})=>React.createElement('section',null,React.createElement('h2',null,title),children),PageHeading:()=>null,SectionLink:({href,children})=>React.createElement('a',{href},children)},'@/lib/auth/session':{requireOwner:async()=>{if(!owner)throw Error('denied')}},'@/lib/news/queries':{getNewsSourceStatus:async()=>({unavailable:false,sources:[]})},'@/lib/llm/status':{getTaggingStatus:async()=>t},'@/lib/news/quality':{getQualityStatus:async()=>q},'./actions':{}};
 const exports={};runInNewContext(`(function(exports,require){${code}\n})`,{Intl,Date,Object})(exports,n=>{if(!(n in deps))throw Error(n);return deps[n]});return exports.default;
}
test('owner pass status distinguishes last in-flight request from completion and preserves matched counts',async()=>{
 let html=renderToStaticMarkup(await fixture()({searchParams:Promise.resolve({})}));assert.match(html,/quality pass is in progress/);assert.doesNotMatch(html,/one-attempt pass is complete/);assert.match(html,/10 articles \/ 8 story clusters/);assert.match(html,/Articles with sectors/);assert.match(html,/<td>0<\/td><td>6<\/td>/);assert.match(html,/Story clusters with tickers/);
 html=renderToStaticMarkup(await fixture({q:{...quality,inFlight:0,invalid:1,completed:true}})({searchParams:Promise.resolve({})}));assert.match(html,/one-attempt pass is complete/);
 html=renderToStaticMarkup(await fixture({q:{...quality,inFlight:0,uncertain:1}})({searchParams:Promise.resolve({})}));assert.match(html,/paused for billing reconciliation/);assert.doesNotMatch(html,/one-attempt pass is complete/);
});
test('unstarted and unavailable status blocks manual dispatch; setup remains owner-only',async()=>{
 for(const q of [{...quality,started:false},{...quality,unavailable:true}]){const html=renderToStaticMarkup(await fixture({q})({searchParams:Promise.resolve({})}));assert.match(html,/<button[^>]*disabled[^>]*>Tag next story<\/button>/);}
 await assert.rejects(fixture({owner:false})({searchParams:Promise.resolve({})}),/denied/);
});
