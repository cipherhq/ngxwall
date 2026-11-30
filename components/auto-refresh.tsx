'use client';
import {Children,isValidElement,createContext,useCallback,useContext,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,useTransition,type ComponentPropsWithoutRef,type ReactNode,type RefObject} from 'react';
import {useFormStatus} from 'react-dom';
import {usePathname,useRouter,useSearchParams} from 'next/navigation';
import {createRefreshCoordinator,readAge,refreshUrl,type ReadReceipt,type RefreshState} from '@/lib/refresh/coordinator.mjs';

type Coordinator=ReturnType<typeof createRefreshCoordinator>;
type RefreshContextValue={state:RefreshState;ageNow:number;url:string;readId:string|null;receive:(value:ReadReceipt)=>void;request:()=>boolean;block:(id:string,pending:boolean)=>void;capture:(form:HTMLFormElement)=>()=>void;submitted:(form:HTMLFormElement,native:boolean)=>void;settled:(form:HTMLFormElement)=>void;committed:(form:HTMLFormElement,defaults:string)=>void;readError:(reset:()=>void)=>()=>void};
const RefreshContext=createContext<RefreshContextValue|null>(null);
const initialState:RefreshState={status:'pending',refreshing:false,updatedAt:null,calendarKnown:false};
function editing(element:Element|null) {return element instanceof HTMLElement && (element.matches('input,select,textarea,[contenteditable]:not([contenteditable="false"])') || Boolean(element.closest('[contenteditable]:not([contenteditable="false"])')));}
type RenderedDefaults=Map<string,(string|boolean|string[]|undefined)[]>;
/** Read committed default props rather than treating the user's live DOM as saved.
 * Select defaults need the rendered props: React does not update defaultSelected
 * when only an uncontrolled select's defaultValue changes after mount. */
function renderedDefaults(children:ReactNode) {
 const values:RenderedDefaults=new Map();
 function visit(nodes:ReactNode){Children.forEach(nodes,node=>{
  if(!isValidElement<{name?:string;type?:string;defaultValue?:string|number|readonly string[];defaultChecked?:boolean;children?:ReactNode}>(node))return;
  const p=node.props,tag=node.type;
  if(tag==='input'||tag==='textarea'||tag==='select'){
   const type=tag==='input'?(p.type||'text'):tag,key=`${tag}:${p.name||''}:${type}`;
   let value:string|boolean|string[]|undefined;
   if(tag==='input'&&['checkbox','radio'].includes(type)){if(p.defaultChecked!==undefined)value=p.defaultChecked;}
   else if(p.defaultValue!==undefined)value=tag==='select'?(Array.isArray(p.defaultValue)?p.defaultValue.map(String):[String(p.defaultValue)]):String(p.defaultValue);
   const entries=values.get(key)||[];entries.push(value);values.set(key,entries);
  }
  visit(p.children);
 });}
 visit(children);return values;
}
function formSnapshot(form:HTMLFormElement,defaults=false,rendered:RenderedDefaults=new Map()) {
 const positions=new Map<string,number>();
 const value=(tag:string,name:string,type:string,fallback:unknown)=>{const key=`${tag}:${name}:${type}`,at=positions.get(key)||0;positions.set(key,at+1);return rendered.get(key)?.[at]??fallback;};
 return JSON.stringify(Array.from(form.elements).flatMap((element):unknown[][]=>{
  if(element instanceof HTMLInputElement){if(['hidden','submit','button','reset','image'].includes(element.type))return [];const checked=['checkbox','radio'].includes(element.type),fallback=element.type==='file'?[]:checked?element.defaultChecked:element.defaultValue;return [[element.name,element.type,defaults?value('input',element.name,element.type,fallback):checked?element.checked:element.type==='file'?Array.from(element.files||[]).map(file=>[file.name,file.size,file.lastModified]):element.value]];}
  if(element instanceof HTMLTextAreaElement)return [[element.name,'textarea',defaults?value('textarea',element.name,'textarea',element.defaultValue):element.value]];
  if(element instanceof HTMLSelectElement)return [[element.name,'select',defaults?value('select',element.name,'select',Array.from(element.options).filter(option=>option.defaultSelected).map(option=>option.value)):Array.from(element.selectedOptions).map(option=>option.value)]];
  return [];
 }));
}

export function AutoRefreshProvider({children}:{children:ReactNode}) {
 const router=useRouter(),pathname=usePathname(),search=useSearchParams();
 const url=refreshUrl(pathname+(search.size?'?'+search.toString():''))||pathname;
 const currentUrl=useRef(url);
 const controller=useRef<Coordinator|null>(null),receipt=useRef<ReadReceipt|null>(null);
 const blockers=useRef(new Set<string>()),pendingForms=useRef(new Set<HTMLFormElement>()),dirty=useRef(new Set<HTMLFormElement>()),baselines=useRef(new WeakMap<HTMLFormElement,string>());
 const nativeForms=useRef(new Map<HTMLFormElement,string>());
 const defaults=useRef(new WeakMap<HTMLFormElement,string>()),actionForms=useRef(new Map<HTMLFormElement,{defaults:string;settled:boolean;received:boolean}>());
 const nativeSubmit=useRef(false),transitionBusy=useRef(false),retryRender=useRef<null|(()=>void)>(null);
 const [pending,startTransition]=useTransition(),[state,setState]=useState<RefreshState>(initialState),[ageNow,setAgeNow]=useState(0),[readId,setReadId]=useState<string|null>(null);
 const pendingRef=useRef(pending);
 useLayoutEffect(()=>{currentUrl.current=url;pendingRef.current=pending;},[url,pending]);
 const guardsChanged=useCallback(()=>controller.current?.guardsChanged(),[]);
 const block=useCallback((id:string,active:boolean)=>{if(active)blockers.current.add(id);else blockers.current.delete(id);guardsChanged();},[guardsChanged]);
 const checkDirty=useCallback((form:HTMLFormElement)=>{const previous=baselines.current.get(form);if(previous!==undefined&&previous!==formSnapshot(form))dirty.current.add(form);else dirty.current.delete(form);guardsChanged();},[guardsChanged]);
 const capture=useCallback((form:HTMLFormElement)=>{
  baselines.current.set(form,formSnapshot(form));
  return ()=>{baselines.current.delete(form);dirty.current.delete(form);pendingForms.current.delete(form);nativeForms.current.delete(form);defaults.current.delete(form);actionForms.current.delete(form);guardsChanged();};
 },[guardsChanged]);
 const reconcileAction=useCallback((form:HTMLFormElement)=>{
  const action=actionForms.current.get(form),applied=defaults.current.get(form);
  if(action?.settled&&action.received&&applied!==undefined&&applied!==action.defaults){
   baselines.current.set(form,applied);actionForms.current.delete(form);
  }
  checkDirty(form);
 },[checkDirty]);
 const submitted=useCallback((form:HTMLFormElement,native:boolean)=>{
  if(native){nativeSubmit.current=true;nativeForms.current.set(form,formSnapshot(form));}
  else {pendingForms.current.add(form);actionForms.current.set(form,{defaults:defaults.current.get(form)??formSnapshot(form,true),settled:false,received:false});}
  guardsChanged();
 },[guardsChanged]);
 const settled=useCallback((form:HTMLFormElement)=>{pendingForms.current.delete(form);const action=actionForms.current.get(form);if(action)actionForms.current.set(form,{...action,settled:true});reconcileAction(form);},[reconcileAction]);
 const committed=useCallback((form:HTMLFormElement,snapshot:string)=>{defaults.current.set(form,snapshot);if(actionForms.current.has(form))reconcileAction(form);},[reconcileAction]);
 const settleNative=useCallback(()=>{
  // Treat committed submitted values as applied, preserving edits in transit.
  for(const [form,snapshot] of nativeForms.current){
   baselines.current.set(form,snapshot);
   if(formSnapshot(form)===snapshot)dirty.current.delete(form);else dirty.current.add(form);
  }
  nativeForms.current.clear();nativeSubmit.current=false;
 },[]);
 const receive=useCallback((value:ReadReceipt)=>{
  receipt.current=value;
  if(controller.current?.receive(value)){
   settleNative();
   if(value.ok)setReadId(value.id);
   for(const [form,action]of actionForms.current){actionForms.current.set(form,{...action,received:true});reconcileAction(form);}
   if(!pendingRef.current)transitionBusy.current=false;
   guardsChanged();
  }
 },[guardsChanged,settleNative,reconcileAction]);
 const request=useCallback(()=>controller.current?.request('manual')??false,[]);
 const readError=useCallback((reset:()=>void)=>{retryRender.current=reset;nativeSubmit.current=false;nativeForms.current.clear();controller.current?.readFailed();return ()=>{if(retryRender.current===reset)retryRender.current=null;};},[]);

 useEffect(()=>{
  const instance=createRefreshCoordinator({
   refresh:()=>{transitionBusy.current=true;startTransition(()=>{router.refresh();retryRender.current?.();});},
   onChange:next=>{if(controller.current!==instance)return;setState(next);setAgeNow(Date.now());},currentUrl:()=>currentUrl.current,
   isVisible:()=>document.visibilityState==='visible',isOnline:()=>navigator.onLine,
   isBlocked:()=>nativeSubmit.current||pendingRef.current||transitionBusy.current||blockers.current.size>0||pendingForms.current.size>0||dirty.current.size>0||editing(document.activeElement),
  });
  controller.current=instance;
  instance.start(receipt.current?.url===url?receipt.current:null);
  if(instance.snapshot().status!=='pending'){if(instance.snapshot().status==='live')setReadId(receipt.current?.id??null);settleNative();instance.guardsChanged();}
  const visibility=()=>instance.visibilityChanged(),focus=()=>instance.focus(),connectivity=()=>instance.onlineChanged();
  const edit=(event:Event)=>{const target=event.target;if(!(target instanceof Element))return;const form=target.closest('form');if(form)checkDirty(form);else guardsChanged();};
  const focusChanged=()=>queueMicrotask(guardsChanged);
  const reset=(event:Event)=>{const form=event.target;if(form instanceof HTMLFormElement)queueMicrotask(()=>{baselines.current.set(form,formSnapshot(form));dirty.current.delete(form);guardsChanged();});};
  document.addEventListener('visibilitychange',visibility);window.addEventListener('focus',focus);window.addEventListener('online',connectivity);window.addEventListener('offline',connectivity);
  document.addEventListener('input',edit,true);document.addEventListener('change',edit,true);document.addEventListener('focusin',focusChanged,true);document.addEventListener('focusout',focusChanged,true);document.addEventListener('reset',reset,true);
  const age=setInterval(()=>setAgeNow(Date.now()),15_000);
  return ()=>{instance.dispose();if(controller.current===instance)controller.current=null;clearInterval(age);document.removeEventListener('visibilitychange',visibility);window.removeEventListener('focus',focus);window.removeEventListener('online',connectivity);window.removeEventListener('offline',connectivity);document.removeEventListener('input',edit,true);document.removeEventListener('change',edit,true);document.removeEventListener('focusin',focusChanged,true);document.removeEventListener('focusout',focusChanged,true);document.removeEventListener('reset',reset,true);};
 },[url,router,checkDirty,guardsChanged,settleNative]);
 // A settled lifecycle always releases admission and wakes the current generation.
 // URL replacement may occur while pending stays true, so no observed true edge
 // or newly constructed controller may stand in for the actual pending barrier.
 useEffect(()=>{if(!pending&&!pendingRef.current){transitionBusy.current=false;controller.current?.transitionSettled();guardsChanged();}});

 useEffect(()=>{
  let gesture:{x:number;y:number;armed:boolean}|null=null;
  const start=(event:TouchEvent)=>{
   const target=event.target;
   if(window.innerWidth>699 || event.touches.length!==1 || document.visibilityState!=='visible' || (document.scrollingElement?.scrollTop??window.scrollY)!==0 || !(target instanceof Element) || !target.closest('main') || target.closest('input,select,textarea,button,a,[contenteditable],.table-scroll,.table-wrap,.market-strip') || editing(document.activeElement))return;
   const touch=event.touches[0];gesture={x:touch.clientX,y:touch.clientY,armed:false};
  };
  const move=(event:TouchEvent)=>{
   if(!gesture)return;if(event.touches.length!==1){gesture=null;return;}
   const touch=event.touches[0],dx=touch.clientX-gesture.x,dy=touch.clientY-gesture.y;
   if(dy<0 || Math.abs(dx)>Math.max(12,Math.abs(dy)/2)){gesture=null;return;}
   if(dy>12 && event.cancelable)event.preventDefault();
   gesture.armed=dy>=80;
  };
  const end=()=>{const armed=gesture?.armed;gesture=null;if(armed)controller.current?.request('pull');};
  const cancel=()=>{gesture=null;};
  document.addEventListener('touchstart',start,{passive:true});document.addEventListener('touchmove',move,{passive:false});document.addEventListener('touchend',end,{passive:true});document.addEventListener('touchcancel',cancel,{passive:true});
  return ()=>{document.removeEventListener('touchstart',start);document.removeEventListener('touchmove',move);document.removeEventListener('touchend',end);document.removeEventListener('touchcancel',cancel);};
 },[]);
 const value=useMemo(()=>({state,ageNow,url,readId,receive,request,block,capture,submitted,settled,committed,readError}),[state,ageNow,url,readId,receive,request,block,capture,submitted,settled,committed,readError]);
 return <RefreshContext.Provider value={value}>{children}</RefreshContext.Provider>;
}

export function RefreshReceipt({value}:{value:ReadReceipt}) {const receive=useContext(RefreshContext)?.receive;useLayoutEffect(()=>{receive?.(value);},[receive,value]);return null;}
export function useRefreshReadError(error:Error,reset:()=>void) {const readError=useContext(RefreshContext)?.readError;useLayoutEffect(()=>readError?.(reset),[readError,error,reset]);}
export function useRefreshBlocker(pending:boolean) {const block=useContext(RefreshContext)?.block,id=useId();useLayoutEffect(()=>{block?.(id,pending);return ()=>block?.(id,false);},[block,id,pending]);}
export function useRefreshControl() {const context=useContext(RefreshContext);return {request:context?.request??(()=>false),refreshing:context?.state.refreshing??false,readId:context?.readId??null};}
function FormLifecycle({form}:{form:RefObject<HTMLFormElement|null>}) {
 const status=useFormStatus(),context=useContext(RefreshContext),seen=useRef(false);
 const settled=context?.settled;
 useLayoutEffect(()=>{if(status.pending)seen.current=true;else if(seen.current){seen.current=false;if(form.current)settled?.(form.current);}},[status.pending,settled,form]);
 useRefreshBlocker(status.pending);return null;
}
export function RefreshForm({children,...props}:ComponentPropsWithoutRef<'form'>) {
 const form=useRef<HTMLFormElement>(null),context=useContext(RefreshContext),defaults=useMemo(()=>renderedDefaults(children),[children]);
 const capture=context?.capture,committed=context?.committed;
 // Parent layout runs after the host form ref attaches; descendant effects do not.
 useLayoutEffect(()=>{if(form.current)return capture?.(form.current);},[capture]);
 useLayoutEffect(()=>{if(form.current)committed?.(form.current,formSnapshot(form.current,true,defaults));},[committed,defaults]);
 return <form {...props} ref={form} onSubmitCapture={event=>{props.onSubmitCapture?.(event);if(!event.defaultPrevented&&form.current)context?.submitted(form.current,typeof props.action!=='function');}}>{children}<FormLifecycle form={form}/></form>;
}
export function RefreshToolbar({variant}:{variant:'mobile'|'page'|'wall'}) {
 const context=useContext(RefreshContext);
 if(!context || (variant==='page'&&context.url.split('?')[0]==='/'))return null;
 const {state,ageNow,request}=context;
 const label=state.status==='offline'?'Offline · retrying':state.status==='pending'?'—':`Live · updated ${readAge(state.updatedAt,ageNow)}`;
 return <div className={`refresh-toolbar refresh-toolbar-${variant}`}>
  <span className="refresh-status" role="status" aria-live="polite"><span className={`refresh-dot refresh-dot-${state.status}`} aria-hidden="true"/>{state.status==='live'&&state.updatedAt!==null?<time dateTime={new Date(state.updatedAt).toISOString()} title={new Date(state.updatedAt).toISOString()}>{label}</time>:label}</span>
  <button type="button" className="refresh-button" aria-label="Refresh now" disabled={state.refreshing} onClick={request}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/></svg><span>Refresh</span></button>
  {state.status!=='pending'&&!state.calendarKnown&&<span className="refresh-calendar">Market calendar unavailable</span>}
 </div>;
}
