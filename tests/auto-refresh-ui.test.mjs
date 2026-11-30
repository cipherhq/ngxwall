import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
function fixture() {
 let context,options,instance,refreshes=0,formPending=false;const calls=[],events=new Map(),slots=new Map(),effects=[];let scope,cursor;
 const handle=(target,name,callback)=>events.set(target+name,callback),remove=(target,name)=>events.delete(target+name);
 class Element {constructor(parent=null){this.parent=parent;}closest(selector){if(selector==='form')return this.form??null;if(selector==='main')return this.parent==='main'?this:null;return null;}matches(){return false;}}
 class HTMLElement extends Element {matches(selector){return ['INPUT','SELECT','TEXTAREA'].includes(this.tagName)&&selector.startsWith('input');}}
 class HTMLInputElement extends HTMLElement {constructor(value=''){super();this.tagName='INPUT';this.name='q';this.type='text';this.value=value;}}
 class HTMLTextAreaElement extends HTMLElement {}
 class HTMLSelectElement extends HTMLElement {}
 class HTMLFormElement extends HTMLElement {constructor(elements=[]){super();this.elements=elements;for(const el of elements)el.form=this;}}
 const document={visibilityState:'visible',activeElement:null,scrollingElement:{scrollTop:0},addEventListener:(n,cb)=>handle('document',n,cb),removeEventListener:n=>remove('document',n)};
 const window={innerWidth:390,scrollY:0,addEventListener:(n,cb)=>handle('window',n,cb),removeEventListener:n=>remove('window',n)};
 const slot=init=>{const at=cursor++;if(!slots.get(scope).has(at))slots.get(scope).set(at,init());return [at,slots.get(scope).get(at)];};
 const hooks={createContext:()=>({Provider:'provider'}),useContext:()=>context,useId:()=>scope,useRef:value=>slot(()=>({current:value}))[1],useState:init=>{const [at,value]=slot(()=>init);const store=slots.get(scope);return[value,next=>store.set(at,typeof next==='function'?next(store.get(at)):next)];},useCallback:fn=>{cursor++;return fn;},useMemo:fn=>{cursor++;return fn();},useEffect:fn=>{cursor++;effects.push(fn);},useLayoutEffect:fn=>{cursor++;effects.push(fn);},useTransition:()=>{const [at,pending]=slot(()=>false);const store=slots.get(scope);return[pending,fn=>{store.set(at,true);fn();}];}};
 const deps={react:hooks,'react-dom':{useFormStatus:()=>({pending:formPending})},'react/jsx-runtime':require('react/jsx-runtime'),'next/navigation':{useRouter:()=>({refresh(){refreshes++;}}),usePathname:()=>'/screener',useSearchParams:()=>new URLSearchParams('q=Zenith&sector=Banking')},'@/lib/refresh/coordinator.mjs':{refreshUrl:value=>value,readAge:()=> 'just now',createRefreshCoordinator(value){options=value;instance={start(){},snapshot(){return {status:'pending'};},guardsChanged(){},request(kind){if(!options.isBlocked())calls.push(kind);},receive(){return true;},dispose(){},focus(){},visibilityChanged(){},onlineChanged(){},readFailed(){},transitionSettled(){}};return instance;}}};
 const code=ts.transpileModule(readFileSync(new URL('../components/auto-refresh.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,exports={};
 runInNewContext(`(function(exports,require){${code}\n})`,{Element,HTMLElement,HTMLInputElement,HTMLTextAreaElement,HTMLSelectElement,HTMLFormElement,document,window,navigator:{onLine:true},URLSearchParams,Date,Map,Set,WeakMap,queueMicrotask:fn=>fn(),setInterval:()=>1,clearInterval(){}})(exports,name=>{assert.ok(name in deps,name);return deps[name];});
 function render(name,component,props){scope=name;cursor=0;if(!slots.has(scope))slots.set(scope,new Map());const tree=component(props);while(effects.length)effects.shift()();return tree;}
 const children={type:'StableExistingTree',key:null};const tree=render('provider',exports.AutoRefreshProvider,{children});context=tree.props.value;
 return {exports,render,context,document,window,Element,HTMLInputElement,HTMLFormElement,calls,get options(){return options;},get refreshes(){return refreshes;},emit(name,target){events.get('document'+name)?.({target});},touch(name,event){events.get('document'+name)?.(event);},tree,children,setFormPending(v){formPending=v;}};
}
test('provider preserves the existing child identity and router dispatch never navigates or mutates',()=>{
 const f=fixture();assert.equal(f.tree.props.children,f.children);assert.equal(f.options.currentUrl(),'/screener?q=Zenith&sector=Banking');f.options.refresh();assert.equal(f.refreshes,1);assert.equal(f.options.isBlocked(),true,'pending refresh itself prevents overlap');
});
test('real editable focus and unsaved form changes block refresh until the draft is restored',()=>{
 const f=fixture(),input=new f.HTMLInputElement('Zenith'),form=new f.HTMLFormElement([input]);f.context.capture(form);
 assert.equal(f.options.isBlocked(),false);f.document.activeElement=input;assert.equal(f.options.isBlocked(),true);f.document.activeElement=null;
 input.value='Dangote';f.emit('input',input);assert.equal(f.options.isBlocked(),true,'blur does not discard a dirty filter');
 input.value='Zenith';f.emit('change',input);assert.equal(f.options.isBlocked(),false);input.value='MTN';f.emit('input',input);input.value='Zenith';f.emit('reset',form);assert.equal(f.options.isBlocked(),false);
});
test('real long-running action blockers and native/server submissions are distinct from disabled buttons',()=>{
 const f=fixture(),form=new f.HTMLFormElement();f.context.block('history',true);assert.equal(f.options.isBlocked(),true);f.context.block('history',false);assert.equal(f.options.isBlocked(),false);
 f.context.submitted(form,false);assert.equal(f.options.isBlocked(),true);f.context.settled(form);assert.equal(f.options.isBlocked(),false);
 f.context.submitted(form,true);assert.equal(f.options.isBlocked(),true,'native navigation cannot be interrupted before it completes');
});
test('mobile pull-to-refresh requires a vertical top-of-page gesture and leaves horizontal swipes alone',()=>{
 const f=fixture(),target=new f.Element('main');let prevented=0;const event=(x,y)=>({target,touches:[{clientX:x,clientY:y}],cancelable:true,preventDefault(){prevented++;}});
 f.touch('touchstart',event(20,20));f.touch('touchmove',event(120,30));f.touch('touchend',{});assert.deepEqual(f.calls,[]);assert.equal(prevented,0);
 f.touch('touchstart',event(20,20));f.touch('touchmove',event(22,105));f.touch('touchend',{});assert.deepEqual(f.calls,['pull']);assert.equal(prevented,1);
 f.document.scrollingElement.scrollTop=20;f.touch('touchstart',event(20,20));f.touch('touchmove',event(20,120));f.touch('touchend',{});assert.deepEqual(f.calls,['pull']);
});
test('a pull gesture cannot bypass a focused input or actual action guard',()=>{
 const f=fixture(),target=new f.Element('main');f.context.block('approval',true);f.touch('touchstart',{target,touches:[{clientX:0,clientY:0}]});f.touch('touchmove',{touches:[{clientX:0,clientY:100}],cancelable:false});f.touch('touchend',{});assert.deepEqual(f.calls,[]);
 f.context.block('approval',false);f.document.activeElement=new f.HTMLInputElement();f.touch('touchstart',{target,touches:[{clientX:0,clientY:0}]});f.touch('touchmove',{touches:[{clientX:0,clientY:100}],cancelable:false});f.touch('touchend',{});assert.deepEqual(f.calls,[]);
});


test('same-URL committed native GET clears only the applied draft and preserves later edits',()=>{
 const f=fixture(),input=new f.HTMLInputElement('Zenith'),form=new f.HTMLFormElement([input]);f.context.capture(form);
 input.value='MTN';f.emit('input',input);f.context.submitted(form,true);assert.equal(f.options.isBlocked(),true);
 f.context.receive({url:'/screener?q=Zenith&sector=Banking'});assert.equal(f.options.isBlocked(),false,'committed submitted values become the new applied baseline');
 input.value='Dangote';f.emit('input',input);f.context.submitted(form,true);input.value='GTCO';f.emit('input',input);
 f.context.receive({url:'/screener?q=Zenith&sector=Banking'});assert.equal(f.options.isBlocked(),true,'a draft edited during navigation remains protected');
 input.value='Dangote';f.emit('input',input);assert.equal(f.options.isBlocked(),false,'restoring the newly applied draft clears the guard');
});
