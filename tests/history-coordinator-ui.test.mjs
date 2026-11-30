import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const require=createRequire(import.meta.url);
const progress=(changes={})=>({runId:'45000000-0000-4000-8000-000000000001',total:60,done:0,missing:0,pending:60,collectionEnabled:true,nextDueAt:'2026-11-30T12:00:00Z',...changes});

/** Render the actual component and operate its event handlers with a persistent
 * hook/transition host. The pure coordinator's timers/network are tested apart. */
function fixture() {
 let cursor=0,refreshes=0,apiCalls=0,currentCoordinator;
 const refreshBlockers=[];
 const slots=[];const effects=new Set();const starts=[];
 const hooks={
  useRef(value){const at=cursor++;return slots[at]??= {current:value};},
  useState(value){const at=cursor++;slots[at]??=value;return[slots[at],next=>{slots[at]=typeof next==='function'?next(slots[at]):next;}];},
  useTransition(){const at=cursor++;slots[at]??=false;return[slots[at],callback=>{slots[at]=true;callback();}];},
  useEffect(callback){const at=cursor++;if(!effects.has(at)){effects.add(at);callback();}},
 };
 const code=ts.transpileModule(readFileSync(new URL('../components/history-coordinator.tsx',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const exports={};
 const deps={react:hooks,'react/jsx-runtime':require('react/jsx-runtime'),'./auto-refresh':{useRefreshBlocker(value){refreshBlockers.push(value);}},'next/navigation':{useRouter:()=>({refresh(){refreshes++;}})},'@/lib/market/history-coordinator.mjs':{
  submitHistoryStep:async()=>{apiCalls++;return progress();},
  createHistoryCoordinator(options){currentCoordinator={emit:options.onUpdate,start(p){starts.push(p);return true;},stop(){},dispose(){},visibilityChanged(){}};return currentCoordinator;},
 }};
 runInNewContext(`(function(exports,require){${code}\n})`,{document:{visibilityState:'visible',addEventListener(){},removeEventListener(){}},window:{addEventListener(){},removeEventListener(){}},location:{pathname:'/market-import/history'}})(exports,name=>{assert.ok(name in deps,`Unexpected import ${name}`);return deps[name];});
 function render(p){cursor=0;return exports.HistoryCoordinator({initialProgress:p});}
 function buttons(node,result=[]){if(Array.isArray(node))node.forEach(x=>buttons(x,result));else if(node?.props){if(node.type==='button')result.push(node);buttons(node.props.children,result);}return result;}
 const find=(tree,label)=>{const button=buttons(tree).find(x=>x.props.children===label);assert.ok(button,label);return button.props;};
 return {render,find,starts,refreshBlockers,emit(value){currentCoordinator.emit(value);},finishRefresh(){slots[2]=false;},get refreshes(){return refreshes;},get apiCalls(){return apiCalls;}};
}

test('idle Refresh discards stopped local snapshot and enables only fresh server progress without auto-start',()=>{
 const f=fixture();let tree=f.render(progress());
 f.emit({running:false,inFlight:false,progress:progress({collectionEnabled:false}),message:'Stopped'});tree=f.render(progress());
 assert.equal(f.find(tree,'Run remaining history steps').disabled,true);
 f.find(tree,'Refresh saved progress').onClick();tree=f.render(progress());
 assert.equal(f.refreshes,1);assert.equal(f.find(tree,'Run remaining history steps').disabled,true,'wait for the server refresh transition');
 assert.equal(f.apiCalls,0);assert.deepEqual(f.starts,[]);
 f.finishRefresh();const fresh=progress({done:1,pending:59});tree=f.render(fresh);
 assert.equal(f.find(tree,'Run remaining history steps').disabled,false);
 assert.deepEqual(f.starts,[],'fresh props do not start a job');f.find(tree,'Run remaining history steps').onClick();assert.deepEqual(f.starts,[fresh]);
});

test('refreshed external completion disables Run and a running or in-flight step cannot refresh away its guards',()=>{
 const f=fixture();let tree=f.render(progress());
 f.emit({running:false,inFlight:false,progress:progress({done:1,pending:59}),message:'Paused'});tree=f.render(progress());f.find(tree,'Refresh saved progress').onClick();f.finishRefresh();tree=f.render(progress({done:60,pending:0,nextDueAt:null}));
 assert.equal(f.find(tree,'Run remaining history steps').disabled,true);assert.equal(f.apiCalls,0);assert.deepEqual(f.starts,[]);
 for(const state of [{running:true,inFlight:false},{running:false,inFlight:true}]){f.emit({...state,progress:progress(),message:'Working'});tree=f.render(progress({collectionEnabled:false}));assert.equal(f.find(tree,'Run remaining history steps').disabled,true);assert.equal(f.find(tree,'Refresh saved progress').disabled,true);assert.equal(f.refreshBlockers.at(-1),true,'real history state prevents ordinary refresh');}
});
