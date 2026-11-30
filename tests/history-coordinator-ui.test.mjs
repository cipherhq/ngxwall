import test from 'node:test';
import assert from 'node:assert/strict';
import {refreshClientFixture} from './helpers/refresh-client-fixture.mjs';
const progress=(changes={})=>({runId:'45000000-0000-4000-8000-000000000001',total:60,done:0,missing:0,pending:60,collectionEnabled:true,nextDueAt:'2026-11-30T12:00:00Z',...changes});

/** Render the actual component and operate its event handlers with a persistent
 * hook/transition host. The pure coordinator's timers/network are tested apart. */
function fixture() {
 const client=refreshClientFixture({realCoordinator:true,path:'/market-import/history',query:''});
 let apiCalls=0,currentCoordinator;const starts=[],refreshBlockers=[];
 const exports=client.load('components/history-coordinator.tsx',{'./auto-refresh':{...client.exports,useRefreshBlocker(value){refreshBlockers.push(value);return client.exports.useRefreshBlocker(value);}},'@/lib/market/history-coordinator.mjs':{
  submitHistoryStep:async()=>{apiCalls++;return progress();},
  createHistoryCoordinator(options){currentCoordinator={emit:options.onUpdate,start(p){starts.push(p);return true;},stop(){},dispose(){},visibilityChanged(){}};return currentCoordinator;},
 }});
 function render(p){client.renderProvider();return client.render('history',exports.HistoryCoordinator,{initialProgress:p});}
 function buttons(node,result=[]){if(Array.isArray(node))node.forEach(x=>buttons(x,result));else if(node?.props){if(node.type==='button')result.push(node);buttons(node.props.children,result);}return result;}
 const find=(tree,label)=>{const button=buttons(tree).find(x=>x.props.children===label);assert.ok(button,label);return button.props;};
 return {client,render,find,starts,refreshBlockers,emit(value){currentCoordinator.emit(value);},finishRefresh(){client.receive();client.finishRefresh();},get refreshes(){return client.refreshes;},get apiCalls(){return apiCalls;}};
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

test('automatic, toolbar, focus and History reads share one real in-flight coordinator in both directions',()=>{
 const f=fixture();let tree=f.render(progress());
 f.client.advance(60_000);tree=f.render(progress());assert.equal(f.refreshes,1,'ordinary visible cadence starts one real shared read');
 assert.equal(f.find(tree,'Refresh saved progress').disabled,true);
 f.find(tree,'Refresh saved progress').onClick();f.client.context.request();f.client.instance.focus();f.client.instance.request('auto');
 assert.equal(f.refreshes,1,'manual and focus requests coalesce with the admitted automatic read');assert.equal(f.apiCalls,0);assert.deepEqual(f.starts,[]);
 f.finishRefresh();tree=f.render(progress({done:1,pending:59}));assert.equal(f.find(tree,'Refresh saved progress').disabled,false);
 f.find(tree,'Refresh saved progress').onClick();tree=f.render(progress({done:1,pending:59}));assert.equal(f.refreshes,2);
 f.client.context.request();f.client.instance.focus();f.client.advance(60_000);assert.equal(f.refreshes,2,'a History-owned request blocks another timer/toolbar/focus read');
 assert.equal(f.find(tree,'Run remaining history steps').disabled,true);assert.equal(f.apiCalls,0);assert.deepEqual(f.starts,[]);
 f.finishRefresh();tree=f.render(progress({done:2,pending:58}));assert.equal(f.find(tree,'Run remaining history steps').disabled,false);
});
test('History refresh honors shared dirty-form guards and completes only from a later receipt',()=>{
 const f=fixture(),input=new f.client.HTMLInputElement('applied'),form=new f.client.HTMLFormElement([input]);let tree=f.render(progress());
 f.client.context.capture(form);input.value='draft';f.client.emit('input',input);
 f.find(tree,'Refresh saved progress').onClick();tree=f.render(progress());assert.equal(f.refreshes,0);assert.equal(f.find(tree,'Run remaining history steps').disabled,true);
 input.value='applied';f.client.emit('input',input);assert.equal(f.refreshes,1,'one deferred read after the draft is restored');
 f.client.finishRefresh();tree=f.render(progress());assert.equal(f.find(tree,'Run remaining history steps').disabled,true,'transition settlement without receipt cannot claim fresh progress');
 f.client.advance(30_000);f.finishRefresh();tree=f.render(progress({done:1,pending:59}));assert.equal(f.find(tree,'Run remaining history steps').disabled,false);assert.equal(f.apiCalls,0);assert.deepEqual(f.starts,[]);
});
