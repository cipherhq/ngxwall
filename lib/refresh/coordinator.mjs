const MIN_AUTO_GAP=30_000;
const RECEIPT_TIMEOUT=75_000;
const MAX_BACKOFF=300_000;

export function refreshUrl(value) {
 if(typeof value!=='string' || value.length>16_384 || !value.startsWith('/') || value.startsWith('//'))return null;
 const url=new URL(value,'https://ngxwall.invalid');
 if(url.origin!=='https://ngxwall.invalid')return null;
 url.searchParams.sort();
 return url.pathname+(url.searchParams.size?'?'+url.searchParams.toString():'');
}
export function validateReadReceipt(value) {
 if(!value || typeof value!=='object' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.id || '') || typeof value.ok!=='boolean')return null;
 const url=refreshUrl(value.url),completedAt=Date.parse(value.completedAt);
 const calendar=value.calendar;
 if(!url || typeof value.completedAt!=='string' || !Number.isFinite(completedAt) || new Date(completedAt).toISOString()!==value.completedAt || !calendar || !/^\d{4}-\d{2}-\d{2}$/.test(calendar.date) || !Number.isFinite(Date.parse(calendar.date+'T00:00:00Z')) || new Date(calendar.date+'T00:00:00Z').toISOString().slice(0,10)!==calendar.date || ![true,false,null].includes(calendar.isTradingDay))return null;
 return {id:value.id,url,completedAt:value.completedAt,ok:value.ok,calendar:{date:calendar.date,isTradingDay:calendar.isTradingDay}};
}
export function refreshInterval(path,now,calendar) {
 if(path==='/' || path==='/paper/mine' || path==='/alerts')return 30_000;
 const wat=new Date(now+3_600_000),date=wat.toISOString().slice(0,10),day=wat.getUTCDay(),minute=wat.getUTCHours()*60+wat.getUTCMinutes();
 const session=day>0 && day<6 && calendar?.date===date && calendar.isTradingDay===true;
 return session && ((minute>=9*60 && minute<16*60) || (minute>=16*60+30 && minute<17*60+30)) ? 60_000 : 300_000;
}
export function readAge(completedAt,now) {
 if(completedAt===null)return '—';
 const seconds=Math.max(0,Math.floor((now-completedAt)/1000));
 return seconds<60?'just now':seconds<3600?`${Math.floor(seconds/60)} min ago`:`${Math.floor(seconds/3600)} hr ago`;
}

/** One cooperative client coordinator. Only a committed server receipt can
 * acknowledge a successful read; dispatch/transition start never can. */
export function createRefreshCoordinator({refresh,onChange,currentUrl,isVisible,isOnline,isBlocked,now=Date.now,elapsedNow=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout}) {
 let live=false,disposed=false,timer=null,receiptTimer=null,inFlight=null,lastAttempt=-Infinity;
 let url=refreshUrl(currentUrl()),lastReceipt=null,lastSuccess=null,calendar=null,failures=0,retryAt=0,deferred=null;
 let status='pending';
 const seen=new Set();
 const state=()=>({status,refreshing:Boolean(inFlight),updatedAt:lastSuccess,calendarKnown:calendar?.date===new Date(now()+3_600_000).toISOString().slice(0,10)&&typeof calendar.isTradingDay==='boolean'});
 const emit=()=>{if(!disposed)onChange(state());};
 const clear=()=>{if(timer!==null)cancel(timer);timer=null;};
 function arm() {
  clear();
  if(!live || disposed || inFlight || !isVisible() || !isOnline() || isBlocked())return;
  const interval=refreshInterval(url?.split('?')[0],now(),calendar);
  const ordinary=lastSuccess===null?0:Math.max(0,lastSuccess+interval-now());
  const delay=status==='offline' || deferred==='manual' || deferred==='pull'?Math.max(0,retryAt-elapsedNow()):ordinary;
  const pacing=Math.max(0,lastAttempt+MIN_AUTO_GAP-elapsedNow());
  let wait=Math.max(delay,pacing,retryAt-elapsedNow());
  // Re-evaluate the cadence at WAT session boundaries before dispatching.
  const wat=now()+3_600_000, midnight=Math.floor(wat/86_400_000)*86_400_000;
  const boundary=[9*60,16*60,16*60+30,17*60+30,24*60].map(minute=>midnight+minute*60_000-wat).find(ms=>ms>0);
  if(status!=='offline' && !deferred)wait=Math.min(wait,boundary);
  timer=schedule(()=>{
   timer=null;
   const currentInterval=refreshInterval(url?.split('?')[0],now(),calendar);
   if(status!=='offline' && !deferred && lastSuccess!==null && now()<lastSuccess+currentInterval){arm();return;}
   request(deferred==='manual'||deferred==='pull'?deferred:'auto');
  },wait);
 }
 function failed() {
  if(receiptTimer!==null)cancel(receiptTimer);receiptTimer=null;
  if(!inFlight?.failed){failures++;retryAt=elapsedNow()+Math.min(MAX_BACKOFF,MIN_AUTO_GAP*2**Math.min(failures-1,4));}
  if(inFlight)inFlight.failed=true;
  status='offline';emit();
 }
 function request(kind='manual') {
  if(!live || disposed || !url || refreshUrl(currentUrl())!==url)return false;
  if(inFlight)return false;
  if(!isVisible())return false;
  if(!isOnline()){status='offline';retryAt=Math.max(retryAt,elapsedNow()+MIN_AUTO_GAP);emit();clear();return false;}
  if(isBlocked()){deferred=kind;clear();return false;}
  if(elapsedNow()<retryAt){deferred=kind;arm();return false;}
  if(kind!=='manual' && kind!=='pull' && elapsedNow()<Math.max(lastAttempt+MIN_AUTO_GAP,retryAt)){arm();return false;}
  clear();deferred=null;lastAttempt=elapsedNow();inFlight={failed:false};emit();
  receiptTimer=schedule(()=>{receiptTimer=null;failed();},RECEIPT_TIMEOUT);
  try {refresh();}catch{failed();inFlight=null;emit();arm();}
  return true;
 }
 function receive(value) {
  const incoming=validateReadReceipt(value);
  if(disposed || !incoming || incoming.url!==url || refreshUrl(currentUrl())!==url || seen.has(incoming.id))return false;
  const instant=Date.parse(incoming.completedAt);
  if(lastReceipt && instant<Date.parse(lastReceipt.completedAt))return false;
  seen.add(incoming.id);if(seen.size>64)seen.delete(seen.values().next().value);
  lastReceipt=incoming;calendar=incoming.calendar;
  if(receiptTimer!==null)cancel(receiptTimer);receiptTimer=null;
  if(incoming.ok){lastSuccess=instant;status='live';failures=0;retryAt=0;deferred=null;}
  else failed();
  inFlight=null;emit();arm();return true;
 }
 return {
  start(receipt) {if(live || disposed)return;live=true;if(receipt)receive(receipt);else {emit();arm();}},
  receive,
  request,
  focus(){if(isVisible() && (lastSuccess===null || now()-lastSuccess>60_000 || status==='offline'))request('focus');else arm();},
  visibilityChanged(){if(!isVisible())clear();else this.focus();},
  onlineChanged(){if(!isOnline()){status='offline';clear();emit();}else this.focus();},
  guardsChanged(){if(isBlocked()){clear();return;}if(deferred){const kind=deferred;deferred=null;request(kind);}else arm();},
  transitionSettled(){if(!inFlight)return;failed();inFlight=null;emit();arm();},
  readFailed(){failed();inFlight=null;emit();arm();},
  retryAfter(seconds){if(Number.isFinite(seconds)&&seconds>=0)retryAt=Math.max(retryAt,elapsedNow()+Math.min(seconds,3600)*1000);arm();},
  snapshot:state,
  dispose(){disposed=true;live=false;clear();if(receiptTimer!==null)cancel(receiptTimer);receiptTimer=null;inFlight=null;deferred=null;},
 };
}
