'use client';
import {useRefreshBlocker,useRefreshControl} from './auto-refresh';
import { useEffect,useRef,useState } from 'react';
import { createHistoryCoordinator,submitHistoryStep,type HistoryCoordinatorState,type HistoryProgress } from '@/lib/market/history-coordinator.mjs';

export function HistoryCoordinator({initialProgress}:{initialProgress:HistoryProgress}) {
 const refresh=useRefreshControl();
 const coordinator=useRef<ReturnType<typeof createHistoryCoordinator>|null>(null);
 const [state,setState]=useState<HistoryCoordinatorState>({running:false,inFlight:false,progress:null,message:'Start only while you want this tab to run the remaining authorized steps.'});
 useRefreshBlocker(state.running || state.inFlight);
 const [readRequest,setReadRequest]=useState<{readId:string|null}|null>(null);
 const received=readRequest!==null&&refresh.readId!==readRequest.readId;
 const refreshing=refresh.refreshing||(readRequest!==null&&!received);
 useEffect(()=>{
  const current=createHistoryCoordinator({submit:submitHistoryStep,onUpdate:next=>{setReadRequest(null);setState(next);},isVisible:()=>document.visibilityState==='visible',isCurrentPage:()=>location.pathname==='/market-import/history'});
  coordinator.current=current;
  const hidden=()=>current.visibilityChanged();
  const leaving=()=>current.stop();
  document.addEventListener('visibilitychange',hidden);window.addEventListener('pagehide',leaving);
  return ()=>{document.removeEventListener('visibilitychange',hidden);window.removeEventListener('pagehide',leaving);current.dispose();coordinator.current=null;};
 },[]);
 const progress=received?initialProgress:state.progress || initialProgress;
 const message=readRequest?(received?'Saved progress refreshed.':'Refresh requested. Saved progress will update when the server responds.'):state.message;
 return <section aria-label="Run remaining history steps">
  <p>Keep this tab visible. Each step uses the existing owner action and server safeguards. Pausing this tab stops further submissions; an admitted request may still finish.</p>
  <div className="flex flex-wrap gap-2">
   <button type="button" disabled={refreshing || state.running || state.inFlight || progress.pending===0 || !progress.collectionEnabled} onClick={()=>coordinator.current?.start(progress)}>Run remaining history steps</button>
   <button type="button" disabled={!state.running} onClick={()=>coordinator.current?.stop()}>Pause history run</button>
   <button type="button" disabled={refreshing || state.running || state.inFlight} onClick={()=>{
    setReadRequest({readId:refresh.readId});
    refresh.request();
   }}>Refresh saved progress</button>
  </div>
  <p role="status" aria-live="polite">{message}</p>
  {state.progress && <p>{progress.done} of {progress.total} sessions verified or skipped; {progress.missing} missing; {progress.pending} unfinished.</p>}
 </section>;
}
