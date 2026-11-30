'use client';
import {useRefreshBlocker,useRefreshControl} from './auto-refresh';
import { useEffect,useRef,useState } from 'react';
import { createRecoveryCoordinator,submitRecoveryStep,type RecoveryCoordinatorState,type RecoveryProgress } from '@/lib/market/recovery-coordinator.mjs';

export function RecoveryCoordinator({initialProgress}:{initialProgress:RecoveryProgress}) {
 const refresh=useRefreshControl();
 const coordinator=useRef<ReturnType<typeof createRecoveryCoordinator>|null>(null);
 const [state,setState]=useState<RecoveryCoordinatorState>({running:false,inFlight:false,progress:null,message:'Start only while you want this tab to run the remaining authorized steps.'});
 useRefreshBlocker(state.running || state.inFlight);
 const [readRequest,setReadRequest]=useState<{readId:string|null}|null>(null);
 const received=readRequest!==null&&refresh.readId!==readRequest.readId;
 const refreshing=refresh.refreshing||(readRequest!==null&&!received);
 useEffect(()=>{
  const current=createRecoveryCoordinator({submit:submitRecoveryStep,onUpdate:next=>{setReadRequest(null);setState(next);},isVisible:()=>document.visibilityState==='visible',isCurrentPage:()=>location.pathname==='/market-import/history'});
  coordinator.current=current;
  const hidden=()=>current.visibilityChanged();
  const leaving=()=>current.stop();
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',leaving);
  return ()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',leaving);current.dispose();coordinator.current=null;};
 },[]);
 const progress=received?initialProgress:state.progress || initialProgress;
 const completedMessage=progress.missing>0?'Recovery finished with missing dates. Review the saved reasons and CSV requirements.':'Recovery complete. All three dates have verified session evidence.';
 const message=readRequest?(received?'Saved progress refreshed.':'Refresh requested. Saved progress will update when the server responds.'):!state.running&&!state.inFlight&&progress.pending===0?completedMessage:state.message;
 return <section aria-label="Run recovery steps">
  <p>Keep this tab visible. Each step uses the existing owner action and server safeguards. Pausing this tab stops further submissions; an admitted request may still finish. Each document has at most three actual attempts, fifteen total.</p>
  <div className="flex flex-wrap gap-2">
   <button type="button" disabled={refreshing || state.running || state.inFlight || progress.pending===0 || !progress.collectionEnabled || !progress.activated} onClick={()=>coordinator.current?.start(progress)}>Run recovery steps</button>
   <button type="button" disabled={!state.running} onClick={()=>coordinator.current?.stop()}>Pause recovery run</button>
   <button type="button" disabled={refreshing || state.running || state.inFlight} onClick={()=>{
    setReadRequest({readId:refresh.readId});
    refresh.request();
   }}>Refresh saved progress</button>
  </div>
  <p role="status" aria-live="polite">{message}</p>
  {progress.activated && <>
   <p>Saved recovery: {progress.done} of {progress.total} sessions verified; {progress.missing} missing; {progress.pending} unfinished.</p>
   <p>{progress.requests} of 15 lifetime data attempts used. Original backfill attempts are unchanged.</p>
   <p>Cache-only validation claims: {progress.documents.reduce((sum,document)=>sum+document.cacheChecks,0)} used; at most 2 per document. These do not add source requests.</p>
   <ul aria-label="Saved recovery dates">{progress.dates.map(date=><li key={date.date}><time dateTime={date.date}>{date.date}</time>: {date.status} · {date.step}{date.cacheOnly?' · cache-only validation':''}{date.reason?' · '+date.reason:''}</li>)}</ul>
  </>}
 </section>;
}
