/** This is an explicitly started owner operation, never a read/refresh hook.
 * SQL remains authoritative for source clocks, budgets, leases and Stop. */
export function validateRecoveryProgress(value) {
 if(!value || typeof value!=='object' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.runId || '') || value.total!==3 || typeof value.collectionEnabled!=='boolean') throw Error('Recovery progress unavailable');
 for(const key of ['done','missing','pending']) if(!Number.isSafeInteger(value[key]) || value[key]<0 || value[key]>3) throw Error('Recovery progress unavailable');
 if(value.done+value.missing+value.pending!==3 || (value.pending>0 ? typeof value.nextDueAt!=='string' || !Number.isFinite(Date.parse(value.nextDueAt)) : value.nextDueAt!==null)) throw Error('Recovery progress unavailable');
 if(typeof value.activated!=='boolean'||!Number.isInteger(value.requests)||value.requests<0||value.requests>15||!Array.isArray(value.dates)||value.dates.length!==3||!Array.isArray(value.documents)||value.documents.length!==5)throw Error('Recovery progress unavailable');
 const dates=['2026-10-30','2026-11-05','2026-11-09'];
 if(value.dates.some((d,i)=>!d||d.date!==dates[i]||!['pending','running','verified','missing','conflict'].includes(d.status)||!['summary','shares','import'].includes(d.step)||typeof d.cacheOnly!=='boolean'||(d.reason!==null&&(typeof d.reason!=='string'||d.reason.length>40))))throw Error('Recovery progress unavailable');
 const expected=['2026-10-30:shares','2026-11-05:shares','2026-11-05:summary','2026-11-09:shares','2026-11-09:summary'];
 if(value.documents.some((d,i)=>!d||d.date+':'+d.kind!==expected[i]||!Number.isInteger(d.attempts)||d.attempts<0||d.attempts>3||!Number.isInteger(d.cacheChecks)||d.cacheChecks<0||d.cacheChecks>2)||value.requests!==value.documents.reduce((n,d)=>n+d.attempts,0))throw Error('Recovery progress unavailable');
 if(value.done!==value.dates.filter(d=>d.status==='verified').length||value.missing!==value.dates.filter(d=>d.status==='missing'||d.status==='conflict').length)throw Error('Recovery progress unavailable');

 return Object.freeze({activated:value.activated,requests:value.requests,dates:value.dates,documents:value.documents,runId:value.runId,total:3,done:value.done,missing:value.missing,pending:value.pending,collectionEnabled:value.collectionEnabled,nextDueAt:value.nextDueAt});
}

export function createRecoveryCoordinator({submit,onUpdate,isVisible,isCurrentPage,now=Date.now,elapsedNow=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout}) {
 let running=false,inFlight=false,timer=null,generation=0,lastSubmitted=-Infinity,progress=null,steps=0,disposed=false,lastMessage='';
 const notify=message=>{lastMessage=message;if(!disposed)onUpdate({running,inFlight,progress,message});};
 function stop(message='Paused. Start again to continue from saved progress.') {
  running=false;generation++;if(timer!==null)cancel(timer);timer=null;notify(message);
 }
 const allowed=()=>isVisible() && isCurrentPage();
 function queue(token) {
  if(!running || token!==generation)return;
  if(!allowed())return stop();
  if(!progress.activated)return stop('Recovery has not been authorized.');
  if(!progress.collectionEnabled)return stop('NGX collection is stopped. No further steps will be submitted.');
  if(progress.pending===0)return stop(progress.missing?'Finished with missing sessions. Review the CSV fallback list.':'Backfill complete.');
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
  if(inFlight)return stop('A recovery step is still finishing. Wait before continuing.');
  inFlight=true;steps++;lastSubmitted=elapsedNow();notify('Running one bounded recovery step.');
  try {
   const confirmed=validateRecoveryProgress(await submit());
   if(token!==generation || !running)return;
   if(confirmed.runId!==progress.runId)throw Error('Recovery run changed');
   progress=confirmed;notify('Saved server progress. Waiting for the next due step.');
  } catch {
   if(token===generation && running)stop('Recovery run paused. Refresh saved progress and try again.');
  } finally {
   inFlight=false;
   if(token===generation && running)queue(token);
   else notify(lastMessage);
  }
 }
 return {
  start(initial) {
   if(disposed || running || inFlight)return false;
   try {progress=validateRecoveryProgress(initial);}catch{stop('Recovery progress is unavailable. Refresh before continuing.');return false;}
   if(!allowed())return false;
   running=true;steps=0;const token=++generation;notify('Starting from saved server progress.');queue(token);return running;
  },
  stop,
  visibilityChanged(){if(!isVisible())stop();},
  dispose(){disposed=true;stop();},
 };
}

export async function submitRecoveryStep(fetcher=fetch) {
 const response=await fetcher('/api/internal/ngx-history/recovery',{
  method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',
  headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body:'action=resume',
 });
 if(!response.ok || response.redirected || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || ''))throw Error('Recovery operation unavailable');
 return validateRecoveryProgress(await response.json());
}
