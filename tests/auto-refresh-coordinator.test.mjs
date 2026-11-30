import test from 'node:test';
import assert from 'node:assert/strict';
import {createRefreshCoordinator,readAge,refreshInterval,refreshUrl,validateReadReceipt} from '../lib/refresh/coordinator.mjs';

const wat=(date,time)=>Date.parse(`${date}T${time}+01:00`);
const calendar=(date='2026-11-30',isTradingDay=true)=>({date,isTradingDay});

function fixture({url='/news',at=wat('2026-11-30','08:00:00'),initial=true,visible=true,online=true,blocked=false}={}) {
 let wall=at,elapsed=0,nextTimer=0,nextReceipt=0,throwOnRefresh=false;
 const timers=new Map(),calls=[],states=[];
 const flags={url,visible,online,blocked};
 const receipt=(changes={})=>({
  id:`00000000-0000-4000-8000-${String(++nextReceipt).padStart(12,'0')}`,
  url:flags.url,completedAt:new Date(wall).toISOString(),ok:true,
  calendar:calendar(new Date(wall+3_600_000).toISOString().slice(0,10)),...changes,
 });
 const coordinator=createRefreshCoordinator({
  refresh:()=>{calls.push({at:wall,elapsed,url:flags.url});if(throwOnRefresh)throw Error('Router transport failed');},
  onChange:state=>states.push({...state}),currentUrl:()=>flags.url,
  isVisible:()=>flags.visible,isOnline:()=>flags.online,isBlocked:()=>flags.blocked,
  now:()=>wall,elapsedNow:()=>elapsed,
  schedule:(callback,ms)=>{const id=++nextTimer;timers.set(id,{at:elapsed+ms,callback});return id;},
  cancel:id=>timers.delete(id),
 });
 function advance(ms) {
  const end=elapsed+ms;let executed=0;
  while(true){
   const next=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
   if(!next || next[1].at>end)break;
   if(++executed>1000)throw Error('Timer failed to make bounded progress');
   const delta=Math.max(0,next[1].at-elapsed);wall+=delta;elapsed+=delta;
   timers.delete(next[0]);next[1].callback();
  }
  wall+=end-elapsed;elapsed=end;
 }
 if(initial)coordinator.start(receipt());
 return {coordinator,flags,calls,states,receipt,advance,timers,now:()=>wall,elapsed:()=>elapsed,
  ack:changes=>coordinator.receive(receipt(changes)),
  throwOnRefresh:value=>{throwOnRefresh=value;},
  moveWall:ms=>{wall+=ms;},
 };
}

test('canonical read URLs preserve applied filters and duplicate values without navigating',()=>{
 assert.equal(refreshUrl('/screener?sector=Banking&q=Zenith%20Bank&tag=b&tag=a#results'),'/screener?q=Zenith+Bank&sector=Banking&tag=b&tag=a');
 assert.equal(refreshUrl('/news'),'/news');
 for(const value of ['https://other.example/news','//other.example/news','/\\other.example/news','news',null,'/'+ 'x'.repeat(16_384)])assert.equal(refreshUrl(value),null);
});

test('receipt validation rejects malformed identities, timestamps, dates and calendar assertions',()=>{
 const f=fixture();const valid=f.receipt();
 assert.equal(validateReadReceipt(valid)?.url,'/news');
 for(const change of [
  {id:'not-an-id'},{url:'//other.example/'},{completedAt:'not-a-date'},{completedAt:'2026-11-30'},
  {ok:'true'},{calendar:null},{calendar:{date:'2026-02-30',isTradingDay:true}},
  {calendar:{date:'2026-11-30',isTradingDay:'true'}},
 ])assert.equal(validateReadReceipt({...valid,...change}),null);
 assert.equal(validateReadReceipt({...valid,calendar:calendar('2026-11-30',null)})?.calendar.isTradingDay,null);
 f.coordinator.dispose();
});

test('ordinary cadence uses exact half-open WAT market and import windows',()=>{
 const cases=[['08:59:59.999',300_000],['09:00:00',60_000],['15:59:59.999',60_000],['16:00:00',300_000],['16:29:59.999',300_000],['16:30:00',60_000],['17:29:59.999',60_000],['17:30:00',300_000]];
 for(const [time,expected]of cases)assert.equal(refreshInterval('/screener',wat('2026-11-30',time),calendar()),expected,time);
});

test('weekends, owner closures and unknown or outdated calendars never invent a fast session',()=>{
 const monday=wat('2026-11-30','11:00:00');
 for(const input of [null,undefined,calendar('2026-11-30',false),calendar('2026-11-30',null),calendar('2026-11-29',true)])assert.equal(refreshInterval('/stock',monday,input),300_000);
 for(const date of ['2026-12-05','2026-12-06'])assert.equal(refreshInterval('/stock',wat(date,'11:00:00'),calendar(date,true)),300_000);
 assert.equal(refreshInterval('/stock',wat('2026-12-01','11:00:00'),calendar('2026-11-30',true)),300_000);
});

test('only routes with waiting approvals or alerts get the coalesced 30-second priority cadence',()=>{
 for(const path of ['/','/paper/mine','/alerts'])assert.equal(refreshInterval(path,wat('2026-12-06','22:00:00'),null),30_000);
 for(const path of ['/paper','/paper/setup','/news','/screener','/stock','/forecast','/rules'])assert.equal(refreshInterval(path,wat('2026-11-30','08:00:00'),calendar()),300_000);
});

test('a continuously visible page adopts the fast cadence when the market window opens',()=>{
 const f=fixture({at:wat('2026-11-30','08:59:00')});
 f.advance(59_999);assert.equal(f.calls.length,0);
 f.advance(1);assert.equal(f.calls.length,1,'The 09:00 boundary makes the one-minute-old read due.');
 f.coordinator.dispose();
});

test('an ordinary page re-evaluates a pending fast timer when the market window closes',()=>{
 const f=fixture({at:wat('2026-11-30','15:59:30')});
 f.advance(60_000);assert.equal(f.calls.length,0,'The 16:00 closure changes the ordinary interval to five minutes.');
 f.advance(239_999);assert.equal(f.calls.length,0);
 f.advance(1);assert.equal(f.calls.length,1);f.coordinator.dispose();
});

test('updated age describes the last completed read and never renders a negative age',()=>{
 assert.equal(readAge(null,100),'—');
 assert.equal(readAge(1000,999),'just now');
 assert.equal(readAge(0,59_999),'just now');
 assert.equal(readAge(0,60_000),'1 min ago');
 assert.equal(readAge(0,3_600_000),'1 hr ago');
});

test('a dispatched refresh does not acknowledge success or move updated age',()=>{
 const f=fixture();const original=f.coordinator.snapshot().updatedAt;
 f.advance(12_000);assert.equal(f.coordinator.request('manual'),true);
 assert.equal(f.calls.length,1);assert.equal(f.coordinator.snapshot().refreshing,true);
 assert.equal(f.coordinator.snapshot().updatedAt,original);
 f.advance(1000);assert.equal(f.ack(),true);
 assert.equal(f.coordinator.snapshot().refreshing,false);
 assert.equal(f.coordinator.snapshot().updatedAt,f.now());
 assert.equal(f.coordinator.snapshot().status,'live');f.coordinator.dispose();
});

test('receipts for another URL, duplicate IDs and older reads cannot end an in-flight request',()=>{
 const f=fixture();const before=f.coordinator.snapshot().updatedAt;
 f.advance(5000);f.coordinator.request('manual');
 assert.equal(f.ack({url:'/screener?q=other'}),false);
 assert.equal(f.ack({completedAt:new Date(before-1).toISOString()}),false);
 assert.equal(f.coordinator.snapshot().refreshing,true);
 const current=f.receipt();assert.equal(f.coordinator.receive(current),true);
 f.advance(5000);f.coordinator.request('manual');
 assert.equal(f.coordinator.receive(current),false);
 assert.equal(f.coordinator.snapshot().refreshing,true);
 f.ack();f.coordinator.dispose();
});

test('manual, pull, focus and timer events coalesce into one in-flight read',()=>{
 const f=fixture({url:'/'});f.advance(30_000);
 assert.equal(f.calls.length,1);
 assert.equal(f.coordinator.request('manual'),false);
 assert.equal(f.coordinator.request('pull'),false);
 f.coordinator.focus();f.coordinator.guardsChanged();f.advance(10_000);
 assert.equal(f.calls.length,1);
 f.ack();f.advance(29_999);assert.equal(f.calls.length,1);
 f.advance(1);assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('hidden pages suspend polling and refresh once on return when the read is older than 60 seconds',()=>{
 const f=fixture({at:wat('2026-11-30','11:00:00')});
 f.advance(10_000);f.flags.visible=false;f.coordinator.visibilityChanged();
 f.advance(300_000);f.coordinator.focus();assert.equal(f.calls.length,0);
 f.flags.visible=true;f.coordinator.visibilityChanged();assert.equal(f.calls.length,1);
 f.coordinator.focus();f.coordinator.visibilityChanged();assert.equal(f.calls.length,1);
 f.ack();f.coordinator.dispose();
});

test('returning at exactly 60 seconds waits, but a later focus performs an immediate coalesced read',()=>{
 const f=fixture();f.flags.visible=false;f.coordinator.visibilityChanged();f.advance(60_000);
 f.flags.visible=true;f.coordinator.focus();assert.equal(f.calls.length,0);
 f.advance(1);f.coordinator.focus();assert.equal(f.calls.length,1);
 f.coordinator.focus();assert.equal(f.calls.length,1);f.coordinator.dispose();
});

test('an already admitted read may complete hidden without starting more hidden work',()=>{
 const f=fixture();f.coordinator.request('manual');f.flags.visible=false;f.coordinator.visibilityChanged();
 f.advance(10_000);f.ack();assert.equal(f.coordinator.snapshot().updatedAt,f.now());
 f.advance(600_000);assert.equal(f.calls.length,1);
 f.flags.visible=true;f.coordinator.visibilityChanged();assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('focused edits, dirty forms and real actions defer every trigger until one safe release',()=>{
 for(const guard of ['focused input','dirty form','approval pending','history job pending']){
  const f=fixture();f.flags.blocked=true;
  f.coordinator.request('manual');f.coordinator.request('pull');f.advance(300_000);f.coordinator.focus();
  assert.equal(f.calls.length,0,guard);
  f.flags.blocked=false;f.coordinator.guardsChanged();
  assert.equal(f.calls.length,1,guard);
  f.coordinator.guardsChanged();f.coordinator.focus();assert.equal(f.calls.length,1,guard);
  f.ack();f.coordinator.dispose();
 }
});

test('a still-blocked guard change cannot schedule a zero-delay polling loop',()=>{
 const f=fixture();f.flags.blocked=true;f.coordinator.guardsChanged();
 f.advance(900_000);assert.equal(f.calls.length,0);
 f.flags.blocked=false;f.coordinator.guardsChanged();f.advance(0);
 assert.equal(f.calls.length,1);f.coordinator.dispose();
});

test('failed reads retain the prior success and use bounded exponential backoff',()=>{
 const f=fixture();const before=f.coordinator.snapshot().updatedAt;
 f.coordinator.request('manual');f.coordinator.transitionSettled();
 assert.equal(f.coordinator.snapshot().status,'offline');assert.equal(f.coordinator.snapshot().updatedAt,before);
 let expectedCalls=1;
 for(const delay of [30_000,60_000,120_000,240_000,300_000,300_000]){
  f.advance(delay-1);assert.equal(f.calls.length,expectedCalls);
  f.advance(1);assert.equal(f.calls.length,++expectedCalls);
  f.coordinator.transitionSettled();
 }
 f.coordinator.dispose();
});

test('a confirmed backend failure is not a successful read and a later receipt resets backoff',()=>{
 const f=fixture();const before=f.coordinator.snapshot().updatedAt;
 f.coordinator.request('manual');f.advance(1000);f.ack({ok:false});
 assert.equal(f.coordinator.snapshot().status,'offline');assert.equal(f.coordinator.snapshot().updatedAt,before);
 f.advance(30_000);assert.equal(f.calls.length,2);f.ack();
 assert.equal(f.coordinator.snapshot().status,'live');assert.equal(f.coordinator.snapshot().updatedAt,f.now());
 f.advance(299_999);assert.equal(f.calls.length,2);
 f.advance(1);assert.equal(f.calls.length,3);f.coordinator.dispose();
});

test('a missing receipt becomes offline but cannot overlap an unsettled router request',()=>{
 const f=fixture();f.coordinator.request('manual');f.advance(75_000);
 assert.equal(f.coordinator.snapshot().status,'offline');assert.equal(f.coordinator.snapshot().refreshing,true);
 f.advance(600_000);f.coordinator.focus();assert.equal(f.coordinator.request('manual'),false);assert.equal(f.calls.length,1);
 f.coordinator.transitionSettled();f.advance(0);assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('router dispatch errors become offline without advancing the last completed read',()=>{
 const f=fixture();const before=f.coordinator.snapshot().updatedAt;
 f.throwOnRefresh(true);f.coordinator.request('manual');
 assert.equal(f.coordinator.snapshot().status,'offline');assert.equal(f.coordinator.snapshot().refreshing,false);
 assert.equal(f.coordinator.snapshot().updatedAt,before);
 f.throwOnRefresh(false);f.advance(30_000);assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('offline pages do not poll and reconnect only retries when visible and eligible',()=>{
 const f=fixture();f.flags.online=false;f.coordinator.onlineChanged();f.advance(300_000);
 f.coordinator.focus();assert.equal(f.calls.length,0);
 f.flags.visible=false;f.flags.online=true;f.coordinator.onlineChanged();assert.equal(f.calls.length,0);
 f.advance(30_000);f.flags.visible=true;f.coordinator.visibilityChanged();assert.equal(f.calls.length,1);
 f.ack();f.coordinator.dispose();
});

test('focus and reconnect cannot create an automatic burst inside the 30-second floor',()=>{
 const f=fixture();f.coordinator.request('manual');f.coordinator.transitionSettled();
 for(let n=0;n<20;n++){f.coordinator.focus();f.coordinator.onlineChanged();}
 f.advance(29_999);assert.equal(f.calls.length,1);
 f.advance(1);assert.equal(f.calls.length,2);f.coordinator.dispose();
});

test('Retry-After delays live automatic cadence without a zero-delay timer loop',()=>{
 const f=fixture({url:'/'});f.coordinator.retryAfter(120);
 f.advance(119_999);assert.equal(f.calls.length,0);
 f.advance(1);assert.equal(f.calls.length,1);f.coordinator.dispose();
});

test('manual and pull refreshes honor an explicit Retry-After while retaining one deferred request',()=>{
 for(const kind of ['manual','pull']){
  const f=fixture();f.coordinator.retryAfter(120);
  assert.equal(f.coordinator.request(kind),false,kind);f.advance(119_999);assert.equal(f.calls.length,0,kind);
  f.advance(1);assert.equal(f.calls.length,1,kind);f.coordinator.dispose();
 }
});

test('disposal and a changed URL fence stale callbacks and receipts',()=>{
 const f=fixture();const pending=[...f.timers.values()].map(t=>t.callback);
 f.flags.url='/screener?q=ZENITHBANK';f.advance(300_000);assert.equal(f.calls.length,0);
 assert.equal(f.ack({url:'/news'}),false);
 f.coordinator.dispose();for(const callback of pending)callback();f.advance(900_000);
 assert.equal(f.coordinator.request('manual'),false);assert.equal(f.calls.length,0);
 assert.equal(f.timers.size,0);
});
