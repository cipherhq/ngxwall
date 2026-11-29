import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { watDate } from '../lib/market/validation.mjs';
function load(path,deps,globals={}) {
 const src=readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};runInNewContext(`(function(exports,require){${js}\n})`,{console,Date,...globals})(exports,name=>{if(!(name in deps))throw Error(`Unexpected dependency ${name}`);return deps[name]});return exports;
}
function fixture() {
 const s={ledger:[],calendar:[{calendar_date:'2026-11-27',is_trading_day:true},{calendar_date:'2026-11-28',is_trading_day:false},{calendar_date:'2026-11-29',is_trading_day:false}],calls:[],alerts:[],fail:false,claim:'lease-token',count:146};
 const db={from(table){const q={select:()=>q,eq:()=>q,gte:()=>q,lte:()=>q,order:()=>q,then(resolve){return Promise.resolve({data:table==='market_calendar'?s.calendar:s.ledger,error:null}).then(resolve)}};return q},async rpc(name,args){s.calls.push({name,args});return {data:name==='market_claim_scheduler_slot'?s.claim:true,error:null}}};
 const m=load('lib/market/manual-eod.ts',{'server-only':{},'@/lib/auth/supabase':{adminClient:()=>db},'./official':{importOfficialEod:async(...args)=>{s.calls.push({name:'adapter',args});if(s.fail)throw Error('private source detail');return s.count}},'./official-parser.mjs':{officialSummaryUrl:date=>`https://doclib.ngxgroup.com/${date}.pdf`},'./validation.mjs':{watDate},'@/lib/alerts':{emitAlert:async e=>{s.alerts.push(e)}}});
 return {s,m};
}
const now=new Date('2026-11-29T11:00:00Z');
test('manual import is fixed to Friday and exact WAT execution window',async()=>{
 const {s,m}=fixture();
 assert.equal(m.manualImportWindowOpen(new Date('2026-11-28T22:59:59Z')),false);
 assert.equal(m.manualImportWindowOpen(new Date('2026-11-28T23:00:00Z')),true);
 assert.equal(m.manualImportWindowOpen(new Date('2026-11-29T23:00:00Z')),false);
 assert.equal((await m.runAuthorizedManualEod(new Date('2026-11-30T00:00:00Z'))).status,410);assert.equal(s.calls.length,0);
 const result=await m.runAuthorizedManualEod(now);assert.equal(result.status,200);assert.equal(result.count,146);
 assert.deepEqual(Array.from(s.calls.find(x=>x.name==='adapter').args),['2026-11-27','16:30','lease-token']);assert.equal(s.alerts.length,0);
});
test('manual success, active claim, exhausted budget and incomplete calendar deny before adapter',async()=>{
 for(const ledger of [[{slot:'16:30',status:'success',attempt_count:1}],[{slot:'16:30',status:'running',attempt_count:1,lease_expires_at:'2026-11-29T12:00:00Z'}],[{slot:'16:30',status:'failed',attempt_count:3}]]){
  const {s,m}=fixture();s.ledger=ledger;assert.equal((await m.runAuthorizedManualEod(now)).status,409);assert.equal(s.calls.length,0);
 }
 const {s,m}=fixture();s.calendar.pop();assert.equal((await m.runAuthorizedManualEod(now)).status,409);assert.equal(s.calls.length,0);
});
test('manual retries use next unused slot and atomic denied claim never fetches',async()=>{
 const {s,m}=fixture();s.ledger=[{slot:'16:30',status:'failed',attempt_count:1}];
 assert.equal((await m.runAuthorizedManualEod(now)).status,200);assert.equal(s.calls[0].args.p_slot,'17:00');
 const f=fixture();f.s.claim=null;assert.equal((await f.m.runAuthorizedManualEod(now)).status,409);assert.equal(f.s.calls.some(x=>x.name==='adapter'),false);
});
test('source failure and unexpected source date preserve fenced failure status and alert',async()=>{
 for(const mode of ['fail','no_session']){
  const {s,m}=fixture();if(mode==='fail')s.fail=true;else s.count='no_session';
  assert.equal((await m.runAuthorizedManualEod(now)).status,503);assert.equal(s.calls.at(-1).name,'market_finish_scheduler_slot');assert.equal(s.calls.at(-1).args.p_status,'failed');assert.equal(s.alerts.length,1);assert.doesNotMatch(s.alerts[0].detail,/private source/);
 }
});
test('manual route authenticates owner first and rejects CSRF and all caller parameters',async()=>{
 let owner=false,runs=0;
 const route=load('app/api/internal/ngx-eod/manual/route.ts',{'next/server':{NextResponse:{json:(body,init)=>({body,...init})}},'@/lib/auth/session':{requireOwner:async()=>{if(!owner)throw Error('redirect')}},'@/lib/auth/supabase':{appOrigin:()=> 'https://ngxwall.vercel.app'},'@/lib/market/manual-eod':{MANUAL_TRADE_DATE:'2026-11-27',runAuthorizedManualEod:async()=>{runs++;return {status:200,count:146}}}});
 const request=(origin='https://ngxwall.vercel.app',body='',search='')=>({headers:new Headers({origin}),nextUrl:{search},text:async()=>body});
 await assert.rejects(route.POST(request()),/redirect/);assert.equal(runs,0);
 owner=true;assert.equal((await route.POST(request('https://evil.example'))).status,403);
 assert.equal((await route.POST(request(undefined,'date=2026-11-30'))).status,400);
 assert.equal((await route.POST(request(undefined,'','?date=2026-11-30'))).status,400);assert.equal(runs,0);
 assert.equal((await route.POST(request())).status,200);assert.equal(runs,1);
});
