'use client';
import {useEffect,useRef,useState}from'react';
import {useRefreshBlocker,useRefreshControl}from'./auto-refresh';
import {createPrimaryCoordinator,submitPrimaryStep,validatePrimaryProgress,type PrimaryProgress,type PrimaryCoordinatorState}from'@/lib/fundamentals/coordinator.mjs';

export function PrimaryFundamentalsCoordinator({initialProgress}:{initialProgress:PrimaryProgress}){
 const controlInFlight=useRef(false);
 const refresh=useRefreshControl(),coordinator=useRef<ReturnType<typeof createPrimaryCoordinator>|null>(null);
 const[state,setState]=useState<PrimaryCoordinatorState>({running:false,inFlight:false,progress:null,message:'Start acquisition only when you want to run the reviewed document requests.'});
 const[saved,setSaved]=useState<PrimaryProgress|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState<string|null>(null),[digest,setDigest]=useState('');
 const[read,setRead]=useState<{id:string|null}|null>(null),received=read!==null&&read.id!==refresh.readId;
 const progress=received?initialProgress:saved||initialProgress,refreshing=refresh.refreshing||(read!==null&&!received);
 useRefreshBlocker(state.running||state.inFlight||busy);
 useEffect(()=>{
  const current=createPrimaryCoordinator({submit:submitPrimaryStep,isVisible:()=>document.visibilityState==='visible',isCurrentPage:()=>location.pathname==='/market-setup/fundamentals',onUpdate:next=>{setState(next);if(next.progress)setSaved(prior=>prior&&(prior.revision>next.progress!.revision||prior.sourceRevision>next.progress!.sourceRevision)?prior:next.progress);}});
  coordinator.current=current;const hidden=()=>current.visibilityChanged(),leaving=()=>current.stop();
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',leaving);
  return()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',leaving);current.dispose();coordinator.current=null;};
 },[]);
 async function control(action:'start'|'resume'|'stop'|'accept'){
  if(controlInFlight.current)return;controlInFlight.current=true;coordinator.current?.stop();setBusy(true);setRead(null);setMessage(null);
  try{
   const body=action==='accept'?`action=accept&digest=${digest}&revision=${progress.revision}&sourceRevision=${progress.sourceRevision}`:`action=${action}`;
   const response=await fetch('/api/internal/fundamentals/primary',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/x-www-form-urlencoded','Accept':'application/json'},body});
   if(!response.ok||response.redirected||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw Error('Unavailable');
   setSaved(validatePrimaryProgress(await response.json()));setMessage(action==='stop'?'Acquisition stopped. An admitted request may still finish; stale writes are fenced.':action==='accept'?'Reviewed evidence accepted. Refresh the stock view to see any available values.':'Authorization saved. Select Run acquisition steps to begin.');
  }catch{setMessage('The operation could not be confirmed. Refresh saved progress before continuing.');}
  finally{controlInFlight.current=false;setBusy(false);}
 }
 const blocked=busy||refreshing||state.running||state.inFlight;
 const status=read?(received?'Saved progress refreshed.':'Refreshing saved progress.'):message||(!state.running&&!state.inFlight&&progress.pending===0?'Acquisition finished. Saved documents still require independent financial review.':state.message);
 return <section aria-label="Primary financial evidence">
  <p>Seven exact NGX documents are authorized for GTCO and ZENITHBANK. Each has one lifetime source request; five other slots stay disabled. Saving or refreshing this page does not fetch a document or accept financial facts.</p>
  <div className="flex flex-wrap gap-2">
   <button type="button" disabled={blocked||progress.enabled||!progress.collectionEnabled} onClick={()=>void control(progress.activated?'resume':'start')}>{progress.activated?'Resume acquisition authorization':'Start primary acquisition'}</button>
   <button type="button" disabled={blocked||!progress.activated||!progress.enabled||!progress.collectionEnabled||progress.pending===0} onClick={()=>{if(controlInFlight.current)return;setMessage(null);setRead(null);coordinator.current?.start(progress);}}>Run acquisition steps</button>
   <button type="button" disabled={!state.running} onClick={()=>coordinator.current?.stop()}>Pause acquisition run</button>
   <button type="button" disabled={busy||!progress.enabled} onClick={()=>void control('stop')}>Stop primary acquisition</button>
   <button type="button" disabled={blocked} onClick={()=>{setMessage(null);setRead({id:refresh.readId});refresh.request();}}>Refresh saved progress</button>
  </div>
  <p>Keep this tab visible while running. Requests are sequential and at least ten seconds apart. Pause stops further browser submissions; Stop saves a durable operation stop. Neither resumes global NGX collection.</p>
  <p role="status" aria-live="polite">{status}</p>
  <p>Saved acquisition: {progress.received} received; {progress.failed} unavailable; {progress.pending} unfinished. {progress.requests} of 7 active lifetime requests used (12 slots total).</p>
  {!progress.collectionEnabled&&<p>NGX collection is stopped. No new source requests can run.</p>}
  <ul aria-label="Saved primary documents">{progress.targets.filter(t=>t.active).map(t=><li key={t.id}>
   <strong>{t.id} · {t.symbol}</strong>: {t.status}{t.cacheOnly?' · cache-only validation':''}{t.reason?' · '+t.reason:''}. Requests {t.attempts}/1; offline checks {t.offlineChecks}/2.
   {t.sha256&&<><span> Retained SHA-256: {t.sha256}; {t.bytes} bytes{t.pages?`; ${t.pages} pages`:''}. </span><a className="text-link" href={`/api/internal/fundamentals/primary/document?target=${t.id}`} download>Download retained {t.id} PDF</a></>}
  </li>)}</ul>
  <form onSubmit={event=>{event.preventDefault();void control('accept');}} className="rule-form">
   <label>Independently approved packet digest<input name="packetDigest" value={digest} onChange={event=>setDigest(event.target.value)} pattern="[a-f0-9]{64}" maxLength={64} required/></label>
   <p>Only a registered independent review of this exact packet can be accepted. A document download alone supplies no P/E, dividend yield or score.</p>
   <button type="submit" disabled={blocked||!progress.enabled||!progress.collectionEnabled||!/^[a-f0-9]{64}$/.test(digest)}>Accept reviewed evidence</button>
  </form>
 </section>;
}
