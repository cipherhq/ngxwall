import test from 'node:test';
import assert from 'node:assert/strict';
import {fetchCompletePages} from '../lib/market/pagination.mjs';
test('collects every row when PostgREST silently caps page size',async()=>{
 const rows=Array.from({length:11},(_,i)=>i);const calls=[];
 const fetcher=async(start,end)=>{calls.push([start,end]);return {data:rows.slice(start,Math.min(end+1,start+3)),count:rows.length,error:null}};
 assert.deepEqual(await fetchCompletePages(fetcher,{maxRows:20,pageSize:5}),rows);
 assert.deepEqual(calls.map(c=>c[0]),[0,3,6,9]);
});
test('fails closed for overflow, missing count, changing count, empty or errored pages',async()=>{
 assert.equal(await fetchCompletePages(async()=>({data:[1],count:11,error:null}),{maxRows:10}),null);
 assert.equal(await fetchCompletePages(async()=>({data:[1],count:null,error:null}),{maxRows:10}),null);
 assert.equal(await fetchCompletePages(async(start)=>({data:[1],count:start?3:2,error:null}),{maxRows:10,pageSize:1}),null);
 assert.equal(await fetchCompletePages(async()=>({data:[],count:2,error:null}),{maxRows:10}),null);
 assert.equal(await fetchCompletePages(async()=>({data:null,count:null,error:new Error('database')}),{maxRows:10}),null);
 assert.deepEqual(await fetchCompletePages(async()=>({data:[],count:0,error:null}),{maxRows:10}),[]);
});
test('explicit history prefix remains bounded despite larger total',async()=>{
 const rows=Array.from({length:30},(_,i)=>i);
 const result=await fetchCompletePages(async(start,end)=>({data:rows.slice(start,Math.min(end+1,start+4)),count:30,error:null}),{maxRows:7,pageSize:5,allowPrefix:true});
 assert.deepEqual(result,rows.slice(0,7));
});
