/** This is an explicitly started owner operation, never a read/refresh hook.
 * SQL remains authoritative for source clocks, budgets, leases and Stop. */
export function validateHistoryProgress(value) {
 if(!value || typeof value!=='object' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.runId || '') || value.total!==60 || typeof value.collectionEnabled!=='boolean') throw Error('History progress unavailable');
 for(const key of ['done','missing','pending']) if(!Number.isSafeInteger(value[key]) || value[key]<0 || value[key]>60) throw Error('History progress unavailable');
 if(value.done+value.missing+value.pending!==60 || (value.pending>0 ? typeof value.nextDueAt!=='string' || !Number.isFinite(Date.parse(value.nextDueAt)) : value.nextDueAt!==null)) throw Error('History progress unavailable');
 return Object.freeze({runId:value.runId,total:60,done:value.done,missing:value.missing,pending:value.pending,collectionEnabled:value.collectionEnabled,nextDueAt:value.nextDueAt});
}

export function createHistoryCoordinator({submit,onUpdate,isVisible,isCurrentPage,now=Date.now,elapsedNow=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout}) {
 let running=false,inFlight=false,timer=null,generation=0,lastSubmitted=-Infinity,progress=null,steps=0,disposed=false,lastMessage='';
 const notify=message=>{lastMessage=message;if(!disposed)onUpdate({running,inFlight,progress,message});};
 function stop(message='Paused. Start again to continue from saved progress.') {
  running=false;generation++;if(timer!==null)cancel(timer);timer=null;notify(message);
 }
 const allowed=()=>isVisible() && isCurrentPage();
 function queue(token) {
  if(!running || token!==generation)return;
  if(!allowed())return stop();
  if(!progress.collectionEnabled)return stop('NGX collection is stopped. No further steps will be submitted.');
  if(progress.pending===0)return stop(progress.missing?'Finished with missing sessions. Review the CSV fallback list.':'Backfill complete.');
  if(steps>=progress.total*8)return stop('Paused after the bounded run. Review saved progress before continuing.');
  const pacing=Math.max(0,lastSubmitted+10_000-elapsedNow());
  const due=Math.max(0,Date.parse(progress.nextDueAt)-now());
  timer=schedule(()=>{timer=null;void step(token);},Math.min(2_147_483_647,Math.max(pacing,due)));
 }
 async function step(token) {
  if(!running || token!==generation)return;
  if(!allowed())return stop();
  // A timer may fire early; minimum spacing survives Pause/Start cycles.
  if(elapsedNow()<lastSubmitted+10_000 || Date.parse(progress.nextDueAt)>now())return queue(token);
  if(inFlight)return stop('A history step is still finishing. Wait before continuing.');
  inFlight=true;steps++;lastSubmitted=elapsedNow();notify('Running one bounded history step.');
  try {
   const confirmed=validateHistoryProgress(await submit());
   if(token!==generation || !running)return;
   if(confirmed.runId!==progress.runId)throw Error('History run changed');
   progress=confirmed;notify('Saved server progress. Waiting for the next due step.');
  } catch {
   if(token===generation && running)stop('History run paused. Refresh saved progress and try again.');
  } finally {
   inFlight=false;
   if(token===generation && running)queue(token);
   else notify(lastMessage);
  }
 }
 return {
  start(initial) {
   if(disposed || running || inFlight)return false;
   try {progress=validateHistoryProgress(initial);}catch{stop('History progress is unavailable. Refresh before continuing.');return false;}
   if(!allowed())return false;
   running=true;steps=0;const token=++generation;notify('Starting from saved server progress.');queue(token);return running;
  },
  stop,
  visibilityChanged(){if(!isVisible())stop();},
  dispose(){disposed=true;stop();},
 };
}

export async function submitHistoryStep(fetcher=fetch) {
 const response=await fetcher('/api/internal/ngx-history/owner',{
  method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:'action=resume',
 });
 if(!response.ok || response.redirected || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || ''))throw Error('History operation unavailable');
 return validateHistoryProgress(await response.json());
}
