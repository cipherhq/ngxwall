/** Explicit visible owner work only; server counters and CAS remain authoritative. */
export function validatePrimaryProgress(value) {
 const fail=()=>{throw Error('Primary progress unavailable');};
 if(!value || typeof value!=='object' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.operationId||''))fail();
 for(const key of ['activated','enabled','collectionEnabled'])if(typeof value[key]!=='boolean')fail();
 for(const key of ['revision','sourceRevision','requests','received','failed','pending'])if(!Number.isSafeInteger(value[key])||value[key]<0)fail();
 if(value.received+value.failed+value.pending!==7 || value.requests>7 || (value.enabled&&!value.activated))fail();
 if(value.pending>0 ? typeof value.nextDueAt!=='string'||!Number.isFinite(Date.parse(value.nextDueAt)) : value.nextDueAt!==null)fail();
 const ids=['C-G1','C-G2','C-Z1','C-Z2','C-Z3','C-G3','C-G4'];
 if(!Array.isArray(value.targets)||value.targets.length!==12)fail();
 for(const [i,t]of value.targets.entries()){
  if(!t||t.slot!==i+1||t.active!==(i<7)||typeof t.cacheOnly!=='boolean'||!Number.isInteger(t.attempts)||t.attempts<0||t.attempts>1||!Number.isInteger(t.offlineChecks)||t.offlineChecks<0||t.offlineChecks>2)fail();
  if(i<7 ? t.id!==ids[i]||!['pending','running','received','failed'].includes(t.status) : t.status!=='disabled'||t.attempts!==0||t.offlineChecks!==0)fail();
  if(t.reason!==null&&(typeof t.reason!=='string'||t.reason.length>100))fail();
  if(t.sha256!==null&&(!/^[a-f0-9]{64}$/.test(t.sha256)||!Number.isSafeInteger(t.bytes)||t.bytes<5||t.bytes>41943040))fail();
  if(t.pages!==null&&(!Number.isInteger(t.pages)||t.pages<1||t.pages>400))fail();
 }
 if(value.requests!==value.targets.reduce((n,t)=>n+t.attempts,0)||value.received!==value.targets.filter(t=>t.status==='received').length||value.failed!==value.targets.filter(t=>t.status==='failed').length||value.pending!==value.targets.filter(t=>t.active&&['pending','running'].includes(t.status)).length)fail();
 return Object.freeze({...value,targets:value.targets.map(t=>Object.freeze({...t}))});
}

export function createPrimaryCoordinator({submit,onUpdate,isVisible,isCurrentPage,now=Date.now,elapsedNow=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout}) {
 let running=false,inFlight=false,timer=null,generation=0,lastSubmitted=-Infinity,progress=null,steps=0,disposed=false,lastMessage='';
 const notify=message=>{lastMessage=message;if(!disposed)onUpdate({running,inFlight,progress,message});};
 function stop(message='Paused. Start again to continue from saved progress.') {
  running=false;generation++;if(timer!==null)cancel(timer);timer=null;notify(message);
 }
 const allowed=()=>isVisible() && isCurrentPage();
 function queue(token) {
  if(!running || token!==generation)return;
  if(!allowed())return stop();
  if(!progress.activated || !progress.enabled)return stop('Primary has not been authorized.');
  if(!progress.collectionEnabled)return stop('NGX collection is stopped. No further steps will be submitted.');
  if(progress.pending===0)return stop(progress.failed?'Acquisition finished with unavailable documents. Review the saved reasons.':'Acquisition finished. Financial facts still require independent review.');
  if(steps>=30)return stop('Paused after the bounded run. Review saved progress before continuing.');
  const pacing=Math.max(0,lastSubmitted+10_000-elapsedNow());
  const due=Math.max(0,Date.parse(progress.nextDueAt)-now());
  timer=schedule(()=>{timer=null;void step(token);},Math.min(2_147_483_647,Math.max(pacing,due)));
 }
 async function step(token) {
  if(!running || token!==generation)return;
  if(!allowed())return stop();
  // A timer may fire early; minimum spacing survives Pause/Start cycles.
  if(elapsedNow()<lastSubmitted+10_000 || Date.parse(progress.nextDueAt)>now())return queue(token);
  if(inFlight)return stop('A primary step is still finishing. Wait before continuing.');
  inFlight=true;steps++;lastSubmitted=elapsedNow();notify('Running one bounded primary step.');
  try {
   const confirmed=validatePrimaryProgress(await submit());
   if(token!==generation || !running)return;
   if(confirmed.operationId!==progress.operationId || confirmed.revision!==progress.revision || confirmed.sourceRevision!==progress.sourceRevision)throw Error('Primary run changed');
   progress=confirmed;notify('Saved server progress. Waiting for the next due step.');
  } catch {
   if(token===generation && running)stop('Primary run paused. Refresh saved progress and try again.');
  } finally {
   inFlight=false;
   if(token===generation && running)queue(token);
   else notify(lastMessage);
  }
 }
 return {
  start(initial) {
   if(disposed || running || inFlight)return false;
   try {progress=validatePrimaryProgress(initial);}catch{stop('Primary progress is unavailable. Refresh before continuing.');return false;}
   if(!allowed())return false;
   running=true;steps=0;const token=++generation;notify('Starting from saved server progress.');queue(token);return running;
  },
  stop,
  visibilityChanged(){if(!isVisible())stop();},
  dispose(){disposed=true;stop();},
 };
}

export async function submitPrimaryStep(fetcher=fetch) {
 const response=await fetcher('/api/internal/fundamentals/primary',{
  method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:'action=run',
 });
 if(!response.ok || response.redirected || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || ''))throw Error('Primary operation unavailable');
 return validatePrimaryProgress(await response.json());
}
