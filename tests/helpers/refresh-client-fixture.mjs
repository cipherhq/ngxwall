import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {createRefreshCoordinator as realRefreshCoordinator,refreshUrl,readAge} from '../../lib/refresh/coordinator.mjs';
const require=createRequire(import.meta.url),React=require('react');
export function refreshClientFixture({realCoordinator=false,path='/screener',query='q=Zenith&sector=Banking'}={}) {
 let context,options,instance,refreshes=0,formPending=false,scope,cursor,sequence=0;
 let now=Date.parse('2026-11-30T12:00:00.000Z'),timerId=0;
 const calls=[],events=new Map(),slots=new Map(),effects=[],passiveEffects=[],timers=new Map(),transitions=new Map();
 const handle=(target,name,callback)=>events.set(target+name,callback),remove=(target,name)=>events.delete(target+name);
 class Element {constructor(parent=null){this.parent=parent;}closest(selector){if(selector==='form')return this.form??null;if(selector==='main')return this.parent==='main'?this:null;return null;}matches(){return false;}}
 class HTMLElement extends Element {matches(selector){return ['INPUT','SELECT','TEXTAREA'].includes(this.tagName)&&selector.startsWith('input');}}
 class HTMLInputElement extends HTMLElement {constructor(value='',name='q',type='text'){super();this.tagName='INPUT';this.name=name;this.type=type;this.value=value;this.defaultValue=value;this.checked=false;this.defaultChecked=false;this.files=[];}}
 class HTMLTextAreaElement extends HTMLElement {}
 class HTMLSelectElement extends HTMLElement {constructor(value,name='choice'){super();this.tagName='SELECT';this.name=name;this.options=['old','new','draft'].map(v=>({value:v,defaultSelected:v===value,selected:v===value}));}get selectedOptions(){return this.options.filter(x=>x.selected);}setValue(value){for(const x of this.options)x.selected=x.value===value;}}
 class HTMLFormElement extends HTMLElement {constructor(elements=[]){super();this.elements=elements;for(const el of elements)el.form=this;}}
 const document={visibilityState:'visible',activeElement:null,scrollingElement:{scrollTop:0},addEventListener:(n,cb)=>handle('document',n,cb),removeEventListener:n=>remove('document',n)};
 const window={innerWidth:390,scrollY:0,addEventListener:(n,cb)=>handle('window',n,cb),removeEventListener:n=>remove('window',n)};
 const slot=init=>{const at=cursor++;if(!slots.get(scope).has(at))slots.get(scope).set(at,init());return [at,slots.get(scope).get(at)];};
 const same=(a,b)=>a!==undefined&&b!==undefined&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const memo=(fn,deps)=>{const [at,old]=slot(()=>({deps,value:fn()}));if(!same(old.deps,deps)){const next={deps,value:fn()};slots.get(scope).set(at,next);return next.value;}return old.value;};
 const effect=(fn,deps,passive=false)=>{const [at,old]=slot(()=>({deps:undefined,cleanup:null})),store=slots.get(scope);if(!same(old.deps,deps)){(passive?passiveEffects:effects).push(()=>{old.cleanup?.();const cleanup=fn();store.set(at,{deps,cleanup});});}};
 const hooks={Children:React.Children,isValidElement:React.isValidElement,createContext:()=>({Provider:'provider'}),useContext:()=>context,useId:()=>scope,useRef:value=>slot(()=>({current:value}))[1],useState:init=>{const [at,value]=slot(()=>typeof init==='function'?init():init),store=slots.get(scope);return[value,next=>store.set(at,typeof next==='function'?next(store.get(at)):next)];},useCallback:(fn,deps)=>memo(()=>fn,deps),useMemo:memo,useEffect:(fn,deps)=>effect(fn,deps,true),useLayoutEffect:effect,useTransition:()=>{const [at,pending]=slot(()=>false),store=slots.get(scope);transitions.set(scope,at);return[pending,fn=>{store.set(at,true);fn();}];}};
 const router={refresh(){refreshes++;}};
 const deps={react:hooks,'react-dom':{useFormStatus:()=>({pending:formPending})},'react/jsx-runtime':require('react/jsx-runtime'),'next/navigation':{useRouter:()=>router,usePathname:()=>path,useSearchParams:()=>new URLSearchParams(query)},'@/lib/refresh/coordinator.mjs':{refreshUrl,readAge,createRefreshCoordinator(value){options=value;if(realCoordinator){instance=realRefreshCoordinator({...value,now:()=>now,elapsedNow:()=>now,schedule:(callback,delay)=>{const id=++timerId;timers.set(id,{at:now+delay,callback});return id;},cancel:id=>timers.delete(id)});}else instance={start(){},snapshot(){return {status:'pending'};},guardsChanged(){},request(kind){if(!options.isBlocked()){calls.push(kind);return true;}return false;},receive(){return true;},dispose(){},focus(){},visibilityChanged(){},onlineChanged(){},readFailed(){},transitionSettled(){}};return instance;}}};
 function load(sourcePath,extra={}){const code=ts.transpileModule(readFileSync(new URL('../../'+sourcePath,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,exports={};runInNewContext(`(function(exports,require){${code}\n})`,{Element,HTMLElement,HTMLInputElement,HTMLTextAreaElement,HTMLSelectElement,HTMLFormElement,document,window,location:{pathname:path},navigator:{onLine:true},URLSearchParams,Date,Map,Set,WeakMap,queueMicrotask:fn=>fn(),setInterval:()=>1,clearInterval(){}})(exports,name=>{const modules={...deps,...extra};assert.ok(name in modules,name);return modules[name];});return exports;}
 const exports=load('components/auto-refresh.tsx');
 function render(name,component,props,flush=true){scope=name;cursor=0;if(!slots.has(scope))slots.set(scope,new Map());const tree=component(props);if(flush){while(effects.length)effects.shift()();while(passiveEffects.length)passiveEffects.shift()();}return tree;}
 const children={type:'StableExistingTree',key:null};let tree;
 function renderProvider(){tree=render('provider',exports.AutoRefreshProvider,{children});context=tree.props.value;return tree;}
 renderProvider();
 function receipt(ok=true){return {id:`83000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`,url:path+(query?'?'+query:''),completedAt:new Date(now).toISOString(),ok,calendar:{date:'2026-11-30',isTradingDay:true}};}
 function receive(ok=true){context.receive(receipt(ok));renderProvider();}
 if(realCoordinator)receive();
 function finishRefresh(){const at=transitions.get('provider');if(at!==undefined)slots.get('provider').set(at,false);renderProvider();}
 function renderForm(form,fields,pending=false){
  formPending=pending;
  const view=render('form',exports.RefreshForm,{children:fields,action:async()=>{}},false),parentLayout=effects.splice(0);
  // React commits descendant layout effects before attaching their enclosing
  // host form ref, then runs the parent function component's layout effects.
  const lifecycle=view.props.children[1];render('form-lifecycle',lifecycle.type,lifecycle.props);
  view.props.ref.current=form;for(const effect of parentLayout)effect();return view;
 }
 return {setQuery(value){query=value;renderProvider();},exports,render,renderProvider,renderForm,load,hooks,get context(){return context;},document,window,Element,HTMLInputElement,HTMLSelectElement,HTMLFormElement,calls,get options(){return options;},get instance(){return instance;},get refreshes(){return refreshes;},emit(name,target){events.get('document'+name)?.({target});},touch(name,event){events.get('document'+name)?.(event);},get tree(){return tree;},children,setFormPending(v){formPending=v;},receive,finishRefresh,advance(ms){const end=now+ms;let steps=0;while(true){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;assert.ok(++steps<100,'finite timers');now=next[1].at;timers.delete(next[0]);next[1].callback();}now=end;renderProvider();}};
}
