import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readAge} from '../lib/refresh/coordinator.mjs';
import {refreshClientFixture as fixture} from './helpers/refresh-client-fixture.mjs';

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

const field=value=>React.createElement('input',{name:'q',defaultValue:value});
function editedAction(){
 const f=fixture(),input=new f.HTMLInputElement('10'),form=new f.HTMLFormElement([input]);
 let view=f.renderForm(form,field('10'));
 input.value='12';f.emit('input',input);view.props.onSubmitCapture({defaultPrevented:false});
 f.renderForm(form,field('10'),true);
 return {f,input,form};
}
test('edited persistent server-action form advances only after settled committed defaults and receipt',()=>{
 const {f,input,form}=editedAction();
 f.renderForm(form,field('12'),false);assert.equal(f.options.isBlocked(),true,'settlement alone is not a committed successful read');
 f.receive();assert.equal(f.options.isBlocked(),false,'saved 12 is the new baseline, not the original 10');
 input.value='13';f.emit('input',input);assert.equal(f.options.isBlocked(),true);input.value='12';f.emit('input',input);assert.equal(f.options.isBlocked(),false);
});
test('an accepted receipt before action settlement cannot release pending work',()=>{
 const {f,form}=editedAction();f.receive();assert.equal(f.options.isBlocked(),true);
 f.renderForm(form,field('12'),false);assert.equal(f.options.isBlocked(),false,'the later actual form commit/settlement completes the baseline lifecycle');
});
test('failed save preserves its edited draft despite settlement and a healthy page receipt',()=>{
 const {f,input,form}=editedAction();f.renderForm(form,field('10'),false);f.receive();
 assert.equal(input.value,'12');assert.equal(f.options.isBlocked(),true,'unchanged authoritative defaults do not turn a failed draft into saved data');
 input.value='10';f.emit('input',input);assert.equal(f.options.isBlocked(),false);
});
test('typing after submission stays unsaved against the newly committed server baseline',()=>{
 const {f,input,form}=editedAction();input.value='13';f.emit('input',input);
 f.renderForm(form,field('12'),false);f.receive();assert.equal(input.value,'13');assert.equal(f.options.isBlocked(),true);
 input.value='12';f.emit('input',input);assert.equal(f.options.isBlocked(),false,'restoring the saved value clears only the later draft');
});
test('committed select defaults use rendered server props without blindly cleaning its live selection',()=>{
 const f=fixture(),select=new f.HTMLSelectElement('old'),form=new f.HTMLFormElement([select]);
 const options=value=>React.createElement('select',{name:'choice',defaultValue:value},['old','new','draft'].map(v=>React.createElement('option',{key:v,value:v},v)));
 let view=f.renderForm(form,options('old'));select.setValue('new');f.emit('change',select);view.props.onSubmitCapture({defaultPrevented:false});f.renderForm(form,options('old'),true);
 select.setValue('draft');f.emit('change',select);f.renderForm(form,options('new'),false);f.receive();assert.equal(f.options.isBlocked(),true);
 assert.equal(select.options.find(x=>x.defaultSelected).value,'old','models React retaining the original uncontrolled DOM defaultSelected');
 select.setValue('new');f.emit('change',select);assert.equal(f.options.isBlocked(),false);
});

test('another failed page read stays offline without pinning an already committed successful form save',()=>{
 const f=fixture({realCoordinator:true}),input=new f.HTMLInputElement('10'),form=new f.HTMLFormElement([input]);
 const view=f.renderForm(form,field('10'));input.value='12';f.emit('input',input);view.props.onSubmitCapture({defaultPrevented:false});f.renderForm(form,field('10'),true);f.renderForm(form,field('12'),false);
 f.receive(false);assert.equal(f.context.state.status,'offline');assert.equal(f.options.isBlocked(),false,'committed saved defaults are not an unsaved draft');
 f.advance(30_000);assert.equal(f.refreshes,1,'bounded read retry remains possible without discarding edits');
});

 test('initial host-ref attachment precedes parent capture and protects blurred drafts across renders',()=>{
 const f=fixture({realCoordinator:true}),input=new f.HTMLInputElement('10'),form=new f.HTMLFormElement([input]);
 f.renderForm(form,field('10'));
 input.value='12';f.document.activeElement=input;f.emit('input',input);f.document.activeElement=null;f.emit('focusout',input);
 assert.equal(f.options.isBlocked(),true,'initial descendant effects run with a null host ref; the parent must still capture the mounted baseline');
 f.renderProvider();f.renderForm(form,field('10'));
 assert.equal(f.options.isBlocked(),true,'rerendering must not recapture the unsaved DOM as applied');
 f.context.request();f.advance(300_000);assert.equal(f.refreshes,0,'manual and automatic refresh both preserve the blurred draft');
 input.value='10';f.emit('input',input);assert.equal(f.refreshes,1,'restoring the applied value releases the deferred read');
 });

 test('actual pending fences URL generations and settled state wakes a controller with no initial timer',()=>{
 const f=fixture({realCoordinator:true});
 assert.equal(f.context.request(),true);f.renderProvider();
 const old=f.instance;assert.equal(f.options.isBlocked(),true);
 f.setQuery('q=Zenith&sector=Banking&view=heatmap');
 assert.notEqual(f.instance,old);assert.equal(f.options.isBlocked(),true,'URL replacement cannot clear the real already-pending barrier');
 f.advance(0);assert.equal(f.refreshes,1,'a new controller cannot dispatch its missing-receipt read while the old transition is pending');
 assert.equal(old.request('manual'),false,'a disposed generation remains fenced');
 f.finishRefresh();
 f.advance(0);assert.equal(f.refreshes,2,'settlement wakes the blocked initial controller even without a previously armed timer or deferred request');
 f.renderProvider();f.receive();assert.equal(f.options.isBlocked(),true,'receipt completion does not clear real pending');
 f.finishRefresh();assert.equal(f.options.isBlocked(),false,'pending false always releases admission, without depending on an old true edge');
 assert.equal(f.context.request(),true);assert.equal(f.refreshes,3,'later manual reads remain usable');
 });
 test('URL receipt arriving while the replacement controller is blocked settles without a duplicate read',()=>{
 const f=fixture({realCoordinator:true});assert.equal(f.context.request(),true);f.renderProvider();
 f.setQuery('q=Zenith&sector=Banking&view=heatmap');f.receive();
 assert.equal(f.context.state.status,'live');f.finishRefresh();f.advance(0);
 assert.equal(f.refreshes,1);assert.equal(f.options.isBlocked(),false);assert.equal(f.context.request(),true);
 });
 test('semantic freshness time exposes only the completed read timestamp and retains visible wording',()=>{
 const f=fixture({realCoordinator:true}),view=f.render('toolbar',f.exports.RefreshToolbar,{variant:'page'}),html=renderToStaticMarkup(view);
 const completed=new Date(f.context.state.updatedAt).toISOString();
 assert.match(html,new RegExp(`<time dateTime="${completed}" title="${completed}">Live · updated ${readAge(f.context.state.updatedAt,f.context.ageNow)}</time>`));
 assert.doesNotMatch(html,/83000000|readId|transitionBusy/);
 });

 test('a settled commit wakes reads even when React never commits an intermediate pending true edge',()=>{
 const f=fixture({realCoordinator:true});assert.equal(f.context.request(),true);
 // React may settle before rendering an intermediate pending=true commit.
 // No synthetic pending=true render is inserted into this regression.
 f.finishRefresh();assert.equal(f.instance.snapshot().status,'offline','missing receipt is not a successful read');
 f.advance(30_000);assert.equal(f.refreshes,2,'real settled false releases the barrier and allows the bounded retry');
 });
