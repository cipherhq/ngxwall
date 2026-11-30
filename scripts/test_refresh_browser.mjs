import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {prepareRefreshFixture} from './refresh_browser_fixture.mjs';
import {inspectMobileHeader,MobileGeometryError} from './refresh_mobile_geometry.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function port(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise((resolve,reject)=>s.close(error=>error?reject(error):resolve()));return p;}
function environment(){const env={NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1',CI:'true'};for(const key of ['PATH','HOME','TMPDIR','TEMP','TMP','SystemRoot','PLAYWRIGHT_BROWSERS_PATH'])if(process.env[key])env[key]=process.env[key];return env;}
async function command(args,cwd){const c=spawn(process.execPath,args,{cwd,env:environment(),stdio:'inherit'});const timer=setTimeout(()=>c.kill('SIGKILL'),240_000);try{const [code,signal]=await once(c,'exit');assert.equal(code,0,`Fixture build failed (${code}/${signal})`);}finally{clearTimeout(timer);}}
async function stop(c){if(!c||c.exitCode!==null||c.signalCode)return;c.kill('SIGTERM');const killer=setTimeout(()=>c.kill('SIGKILL'),5000);try{await once(c,'exit');}finally{clearTimeout(killer);}}
async function waitForServer(base,c){for(let i=0;i<120;i++){if(c.exitCode!==null||c.signalCode)throw Error('Fixture server exited');try{const r=await fetch(base+'/api/fixture-control',{signal:AbortSignal.timeout(1000)});if(r.ok)return;}catch{}await sleep(250);}throw Error('Fixture server did not become ready');}
async function diag(page){return JSON.parse(await page.locator('#client-diagnostics').textContent());}
async function completed(page,previous=null,timeout=12_000){await page.waitForFunction(before=>{const e=document.getElementById('client-diagnostics');if(!e)return false;const d=JSON.parse(e.textContent);return Boolean(d.readId)&&!d.refreshing&&d.readId!==before;},previous,{timeout});return diag(page);}
async function nativeVisibilityContext(){
 const debugPort=await port(),env=environment();for(const key of ['DISPLAY','XAUTHORITY'])if(process.env[key])env[key]=process.env[key];
 // Official CD-034 uses the DEFAULT context: new contexts still install focus overrides.
 // https://github.com/microsoft/playwright/blob/v1.65.1/tests/library/chromium/connect-over-cdp.spec.ts
 const owner=await chromium.launch({headless:false,env,args:[`--remote-debugging-address=127.0.0.1`,`--remote-debugging-port=${debugPort}`]});
 let connection;
 try{
  connection=await chromium.connectOverCDP({endpointURL:`http://127.0.0.1:${debugPort}/`,noDefaults:true});
  const context=connection.contexts()[0];assert.ok(context,'Owned Chromium must expose its default context');
  return {context,async close(){try{await connection.close();}finally{await owner.close();}}};
 }catch(error){try{await connection?.close();}finally{await owner.close();}throw error;}
}
async function main(){
 assert.equal(process.env.CI,'true','Production-mode browser fixture is CI-only; do not run a local Next build.');
 const fixture=await mkdtemp(path.join(os.tmpdir(),'ngxwall-refresh-ci-'));
 let server,browser;const results=[];
 try{
  const manifest=await prepareRefreshFixture(root,fixture);console.log(JSON.stringify({fixture:'actual-candidate-sources',sources:manifest.length,hashes:manifest}));
  const next=path.join(root,'node_modules/next/dist/bin/next');await command([next,'build','--webpack'],fixture);
  const p=await port(),base=`http://127.0.0.1:${p}`;
  server=spawn(process.execPath,[next,'start','--hostname','127.0.0.1','--port',String(p)],{cwd:fixture,env:environment(),stdio:'inherit'});
  await waitForServer(base,server);browser=await chromium.launch({headless:false});
  async function check(name,test,{nativeVisibility=false}={}){
   const native=nativeVisibility?await nativeVisibilityContext():null;
   const context=native?native.context:await browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block'}),outside=[],errors=[],debug=[];
   const recordDebug=entry=>{if(debug.length<12)debug.push(entry);};
   context.on('page',observed=>{
    observed.on('pageerror',e=>{errors.push(e.message.slice(0,500));});
    observed.on('console',message=>{if(message.type()==='error')recordDebug({type:'consoleerror',message:message.text().slice(0,500)});});
    observed.on('requestfailed',request=>{const u=new URL(request.url());recordDebug({type:'requestfailed',path:u.origin===base?u.pathname:'external-blocked',error:request.failure()?.errorText?.slice(0,200)});});
   });
   await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!==base){outside.push(u.origin);await route.abort('blockedbyclient');}else await route.continue();});
   const page=await context.newPage();
   const control=async data=>{const response=await context.request.post(base+'/api/fixture-control',{data});assert.equal(response.status(),200);return response.json();};
   const state=async()=>{const response=await context.request.get(base+'/api/fixture-control');assert.equal(response.status(),200);return response.json();};
   const started=Date.now();try{await control({reset:true});await test({page,control,state,base});assert.deepEqual(outside,[],'Fixture attempted external network');assert.deepEqual(errors,[],'Unhandled application error');results.push({name,status:'PASS',durationMs:Date.now()-started});console.log(JSON.stringify(results.at(-1)));}catch(error){const result={name,status:'FAIL',durationMs:Date.now()-started,error:String(error).slice(0,1800),url:page.url(),body:(await page.locator('body').innerText({timeout:2000}).catch(()=>'' )).slice(-1800),errors:errors.slice(0,12),outside:outside.slice(0,12),debug,windows:await Promise.all(context.pages().slice(0,3).map(p=>p.evaluate(()=>({visibility:document.visibilityState,focused:document.hasFocus(),innerWidth,innerHeight,outerWidth,outerHeight})).catch(()=>({closed:true}))))};results.push(result);console.error(JSON.stringify(result));}finally{if(native)await native.close();else await context.close();}
  }
  await check('applied GET filters retain disclosure and admit another completed read',async({page,base})=>{
   await page.goto(base+'/screener');const initial=await completed(page);assert.ok(await page.locator('main [role="status"] time').getAttribute('datetime'));
   await page.getByText('+ Filter',{exact:true}).click();await page.getByRole('combobox',{name:'Sector',exact:true}).selectOption('Banking');await page.getByRole('textbox',{name:'Search stocks',exact:true}).fill('ZENITH');
   await page.getByRole('button',{name:'Apply',exact:true}).click();await page.waitForURL(u=>u.pathname==='/screener'&&u.searchParams.get('q')==='ZENITH'&&u.searchParams.get('sector')==='Banking');const applied=await completed(page,initial.readId);
   await page.getByText('+ Filter',{exact:true}).click();const url=page.url();await page.getByRole('button',{name:'Refresh now',exact:true}).click();const refreshed=await completed(page,applied.readId);
   assert.notEqual(refreshed.readId,applied.readId);assert.equal(page.url(),url);assert.equal(await page.locator('details.advanced-filters').evaluate(e=>e.open),false);assert.equal(await page.getByRole('textbox',{name:'Search stocks',exact:true}).inputValue(),'ZENITH');assert.equal(await page.locator('select[name="sector"]').inputValue(),'Banking');assert.ok(await page.getByRole('region',{name:'Screener results',exact:true}).getByRole('link',{name:'ZENITHBANK',exact:true}).count());
  });
  await check('blurred dirty form defers manual and real priority timer, then recovers',async({page,state,base})=>{
   await page.goto(base+'/alerts');const before=await completed(page);await page.getByRole('textbox',{name:'Fixture note',exact:true}).waitFor({state:'visible'});const reads=(await state()).reads['/alerts'];
   await page.getByRole('textbox',{name:'Fixture note',exact:true}).fill('unsaved');await page.getByRole('heading',{name:'Fixture form lifecycle',exact:true}).click();await page.getByRole('button',{name:'Refresh now',exact:true}).click();
   await sleep(32_000);assert.equal((await diag(page)).readId,before.readId);assert.equal((await state()).reads['/alerts'],reads);assert.equal(await page.getByRole('textbox',{name:'Fixture note',exact:true}).inputValue(),'unsaved');
   await page.getByRole('textbox',{name:'Fixture note',exact:true}).fill('initial');await page.getByRole('heading',{name:'Fixture form lifecycle',exact:true}).click();await completed(page,before.readId);assert.equal((await state()).reads['/alerts'],reads+1,'Deferred requests must coalesce');
  });
  await check('real hidden tab suspends proven priority polling and stale focus refreshes once',async({page,state,base})=>{
   const foreground=await page.context().newPage();
   try{
    // Preflight actual native activation before spending time on the priority timer.
    const verifyNativeVisibility=async expected=>{await page.waitForFunction(value=>document.visibilityState===value,expected,{timeout:5000,polling:100});console.log(JSON.stringify({nativeVisibilityPreflight:await page.evaluate(()=>({visibility:document.visibilityState,focused:document.hasFocus(),innerWidth,innerHeight,outerWidth,outerHeight}))}));};
    await page.bringToFront();await verifyNativeVisibility('visible');
    await foreground.bringToFront();await verifyNativeVisibility('hidden');
    await page.bringToFront();await verifyNativeVisibility('visible');
   await page.goto(base+'/alerts?q=ZENITH&sector=Banking');const initial=await completed(page);await page.getByRole('textbox',{name:'Fixture note',exact:true}).waitFor({state:'visible'});
   await page.bringToFront();await page.waitForFunction(()=>document.visibilityState==='visible');
   const baseline=(await state()).reads['/alerts'];await completed(page,initial.readId,40_000);assert.equal((await state()).reads['/alerts'],baseline+1,'Real visible priority timer must prove a read is due before the hidden wait');
   const before=await diag(page),url=page.url(),reads=(await state()).reads['/alerts'];
    await foreground.bringToFront();
    await page.waitForFunction(()=>document.visibilityState==='hidden',null,{timeout:5000,polling:100});
    await sleep(65_000);
    assert.equal(await page.evaluate(()=>document.visibilityState),'hidden','A real background tab must remain hidden throughout the wait');
    assert.equal((await state()).reads['/alerts'],reads,'Hidden tabs must suppress the proven 30-second priority cadence');assert.equal((await diag(page)).readId,before.readId);
    await page.bringToFront();await page.waitForFunction(()=>document.visibilityState==='visible');
    await completed(page,before.readId,12_000);await sleep(1500);
    assert.equal((await state()).reads['/alerts'],reads+1,'Visibility and focus must coalesce into one genuinely new read');
    assert.equal(page.url(),url);assert.equal(await page.getByRole('textbox',{name:'Fixture note',exact:true}).inputValue(),'initial');
   }finally{await foreground.close();}
  },{nativeVisibility:true});
  await check('navigation during a delayed read cannot permanently latch admission',async({page,control,base})=>{
   await control({delayMs:1200});await page.goto(base+'/screener');await completed(page);
   await page.getByRole('button',{name:'Refresh now',exact:true}).click();await page.waitForFunction(()=>JSON.parse(document.getElementById('client-diagnostics').textContent).refreshing);
   await page.getByRole('link',{name:'Heatmap',exact:true}).click();await page.waitForURL(u=>u.searchParams.get('view')==='heatmap');const navigated=await completed(page);await page.getByRole('button',{name:'Refresh now',exact:true}).click();await completed(page,navigated.readId);
   await page.getByRole('link',{name:'Table',exact:true}).click();await page.waitForURL(u=>u.searchParams.get('view')==='table');const back=await completed(page);await page.getByRole('button',{name:'Refresh now',exact:true}).click();await completed(page,back.readId);
  });
  await check('real server-action pending guard preserves exactly one save and later reads',async({page,state,base})=>{
   await page.goto(base+'/alerts');await completed(page);await page.getByRole('textbox',{name:'Fixture note',exact:true}).fill('saved-once');
   await page.getByRole('button',{name:'Save fixture note',exact:true}).click();for(let i=0;i<30&&!(await state()).saving;i++)await sleep(20);assert.equal((await state()).saving,true,'Actual action must be pending');const reads=(await state()).reads['/alerts'];
   await page.getByRole('button',{name:'Refresh now',exact:true}).click();await sleep(150);assert.equal((await diag(page)).refreshing,false);assert.equal((await state()).reads['/alerts'],reads,'Refresh must not race the pending save');
   await page.getByText('saved-once',{exact:true}).waitFor();await page.waitForFunction(()=>{const d=JSON.parse(document.getElementById('client-diagnostics').textContent);return d.readId&&!d.refreshing;});
   const settled=await diag(page);await page.getByRole('button',{name:'Refresh now',exact:true}).click();await completed(page,settled.readId);assert.equal((await state()).saves,1);assert.equal(await page.getByRole('textbox',{name:'Fixture note',exact:true}).inputValue(),'saved-once');
  });
  await check('failed real read retains last success and retries with backoff',async({page,control,state,base})=>{
   await page.goto(base+'/screener');const initial=await completed(page);await control({failReads:true});await page.getByRole('button',{name:'Refresh now',exact:true}).click();await page.getByRole('status').filter({hasText:'Offline · retrying'}).waitFor();assert.equal((await diag(page)).readId,initial.readId);
   const reads=(await state()).reads['/screener'];await sleep(2000);assert.equal((await state()).reads['/screener'],reads,'Failed reads must not retry in a storm');await control({failReads:false});await completed(page,initial.readId,45_000);assert.ok(await page.locator('main [role="status"] time').getAttribute('datetime'));
  });
  await check('390px header geometry, disclosure and old released CSS regression',async({page,base})=>{
   await page.setViewportSize({width:390,height:844});
   for(const route of ['/','/screener','/users']){
    await page.goto(base+route);await completed(page);await inspectMobileHeader(page);
    if(route==='/')assert.equal(await page.locator('.wall-topbar').count(),1,'Exercise real Wall selector context');
    // Native summary is a disclosure, not a button role in every Chromium version.
    const summary=page.locator('.mobile-account summary');await summary.click();assert.equal(await page.locator('.mobile-account').evaluate(e=>e.open),true);await summary.press('Escape');assert.equal(await page.locator('.mobile-account').evaluate(e=>e.open),false);await summary.click();await summary.click();assert.equal(await page.locator('.mobile-account').evaluate(e=>e.open),false);
    await inspectMobileHeader(page);
    if(route==='/screener'){const table=page.locator('.table-wrap').first();assert.ok(await table.evaluate(e=>e.scrollWidth>e.clientWidth),'Keep native internal table scrolling');}
   }
   const oldDir=await mkdtemp(path.join(os.tmpdir(),'ngxwall-refresh-old-phone-'));let oldServer;
   try{
    const {stdout:css}=await promisify(execFile)('git',['show','b18b9eb5058932577c92b16a01113f05a383dfc7:app/visual-system.css'],{cwd:root,maxBuffer:1000000});
    assert.equal(createHash('sha256').update(css).digest('hex'),'af6ddf3683204f060a4acb201c8c97e82d1d77ec3c748330b800347e991bfef7','Released CSS must match the pinned production source');
    await prepareRefreshFixture(root,oldDir);await writeFile(path.join(oldDir,'app/visual-system.css'),css);console.log(JSON.stringify({oldPhoneCss:{commit:'b18b9eb5058932577c92b16a01113f05a383dfc7',sha256:'af6ddf3683204f060a4acb201c8c97e82d1d77ec3c748330b800347e991bfef7'}}));
    const next=path.join(root,'node_modules/next/dist/bin/next');await command([next,'build','--webpack'],oldDir);const oldPort=await port(),oldBase=`http://127.0.0.1:${oldPort}`;
    oldServer=spawn(process.execPath,[next,'start','--hostname','127.0.0.1','--port',String(oldPort)],{cwd:oldDir,env:environment(),stdio:'inherit'});await waitForServer(oldBase,oldServer);
    const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
    try{
     const outside=[];await context.route('**/*',async route=>{if(new URL(route.request().url()).origin!==oldBase){outside.push(route.request().url());await route.abort('blockedbyclient');}else await route.continue();});
     const oldPage=await context.newPage();await oldPage.goto(oldBase+'/');await completed(oldPage);
     // Setup/read/control failures above cannot satisfy the expected geometry regression.
     let observed;try{await inspectMobileHeader(oldPage);}catch(error){if(!(error instanceof MobileGeometryError)||!['account-refresh-gap','header-containment'].includes(error.code))throw error;observed=error.code;}
     assert.ok(observed,'Released CSS must fail the same measured gap/containment contract');assert.deepEqual(outside,[]);console.log(JSON.stringify({oldPhoneCssExpectedFailure:observed}));
    }finally{await context.close();}
   }finally{await stop(oldServer);await rm(oldDir,{recursive:true,force:true});}
  });
  const failures=results.filter(result=>result.status!=='PASS');
  console.log(JSON.stringify({browserAcceptance:failures.length?'FAIL':'PASS',cases:results.length,results}));
  assert.equal(results.length,7,'Every independent browser case must run');assert.deepEqual(failures.map(result=>result.name),[],'Every browser acceptance case must pass');
 }finally{await browser?.close();await stop(server);await rm(fixture,{recursive:true,force:true});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
