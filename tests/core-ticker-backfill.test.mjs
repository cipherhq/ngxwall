import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBackfillPlan} from '../scripts/core-ticker-backfill.mjs';
import {matchArticleTickers} from '../lib/llm/ticker-match.mjs';

test('offline backfill reports all and company relevant shares without LLM calls',()=>{
 const instruments=[{symbol:'TESTBANK',name:'Test Bank PLC'}];
 const common={article_id:'a',created_at:'2026-12-02T12:00:00Z',url:'https://example.test',excerpt:null};
 const tags=[{...common,id:'1',headline:'Test Bank PLC results',event_type:'other',tickers:[]},{...common,id:'2',headline:'Inflation increases',event_type:'macro',tickers:[]},{...common,id:'3',headline:'General earnings',event_type:'earnings',tickers:[{symbol:'TESTBANK',direction:'up'}]}];
 const p=makeBackfillPlan({asOf:'2026-12-02T13:00:00Z',instruments,tags,articles:[{id:'untagged',headline:'TESTBANK expansion'}]});
 assert.deepEqual(p.articleRows,[{id:'untagged',tickers:[{symbol:'TESTBANK',direction:'neutral'}]}]);
 assert.deepEqual(p.metrics.all,{total:3,before:1,after:1});
 assert.deepEqual(p.metrics.companyRelevant,{total:2,before:1,after:1});
 assert.deepEqual(p.rows.map(x=>x.tickers),[[{symbol:'TESTBANK',direction:'neutral'}],[],[]]);
});

test('article projections stay within the 12-ticker RPC limit',()=>{
 const instruments=Array.from({length:13},(_,i)=>({symbol:`TST${String(i).padStart(2,'0')}`,name:`Test Company ${i} PLC`}));
 const article={id:'many-issuers',headline:instruments.map(({symbol})=>symbol).join(' ')};
 const matches=matchArticleTickers(article,instruments);
 assert.equal(matches.length,13);
 const plan=makeBackfillPlan({asOf:'2026-12-02T13:00:00Z',instruments,tags:[],articles:[article]});
 assert.deepEqual(plan.articleRows[0].tickers,matches.slice(0,12).map(symbol=>({symbol,direction:'neutral'})));
});
