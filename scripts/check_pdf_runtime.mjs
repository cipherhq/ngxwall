// Run after next build: verify the deployed route traces, then parse a PDF in
// an isolated copy containing only those traced PDF runtime dependencies.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import ts from 'typescript';
import {syntheticPdf,syntheticNbsZip,syntheticNbsCatalog} from './pdf-fixtures.mjs';

const root=process.cwd();
const fixtureDirectory=mkdtempSync(path.join(tmpdir(),'ngxwall-pdf-fixture-'));
process.on('exit',()=>rmSync(fixtureDirectory,{recursive:true,force:true}));
const pdfPath=process.argv[2]??path.join(fixtureDirectory,'fixture.pdf');
if (!process.argv[2]) writeFileSync(pdfPath,syntheticPdf());
const nbsZipPath=path.join(fixtureDirectory,'synthetic-cpi.zip');
writeFileSync(nbsZipPath,syntheticNbsZip());

// Exercise the actual built scheduler route and adapter, not merely PDF.js.
// The preload freezes a valid slot, supplies synthetic DB responses, and denies
// all external traffic. Reaching the shares-download stub proves the compiled
// adapter extracted and validated the summary's date successfully.
const preload=path.join(fixtureDirectory,'offline-runtime.mjs');
const reached=path.join(fixtureDirectory,'compiled-extraction-passed');
const nbsReached=path.join(fixtureDirectory,'compiled-buffer-extraction-passed');
writeFileSync(preload,`
import fs from 'node:fs';
const NativeDate=Date;
const frozen=process.env.PDF_RUNTIME_MODE==='nbs'?'2026-11-27T17:15:00Z':'2026-11-27T15:45:00Z';
globalThis.Date=class extends NativeDate {constructor(...args){super(...(args.length?args:[frozen]));}static now(){return new NativeDate(frozen).getTime();}static parse(value){return NativeDate.parse(value);}static UTC(...args){return NativeDate.UTC(...args);}};
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json',...headers}});
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 if(url.hostname==='microdata.nigerianstat.gov.ng'&&process.env.PDF_RUNTIME_MODE==='nbs'){
  if(url.pathname==='/robots.txt')return new Response(null,{status:404});
  if(url.pathname==='/index.php/catalog/154/related-materials')return new Response(${JSON.stringify(syntheticNbsCatalog)});
  if(url.pathname==='/index.php/catalog/154/download/9999')return new Response(fs.readFileSync(${JSON.stringify(nbsZipPath)}));
  throw Error('Unexpected synthetic CPI URL');
 }
 if(url.hostname==='doclib.ngxgroup.com') {
   if(url.pathname.includes('DAILY%20SUMMARY'))return new Response(fs.readFileSync(${JSON.stringify(path.resolve(pdfPath))}),{headers:{'content-type':'application/pdf'}});
   if(url.pathname.includes('SHARES%20OUTSTANDING')){fs.writeFileSync(${JSON.stringify(reached)},'passed');throw Error('OFFLINE_EXPECTED_SHARES_STOP');}
   throw Error('Unexpected offline source URL');
 }
 if(url.hostname!=='supabase.runtime.invalid')throw Error('External network denied by PDF runtime test');
 const rpc=url.pathname.split('/rpc/')[1];
 if(process.env.PDF_RUNTIME_MODE==='nbs'){
  if(rpc==='app_check_rate_limit')return json([{allowed:true,retry_after:0}]);
  const args=init?.body?JSON.parse(init.body):{};
  if(rpc==='strip_claim')return json(args.p_source==='nbs'?'10000000-0000-4000-8000-000000000001':null);
  if(rpc==='strip_admit')return json(true);
  if(rpc==='strip_finish'){
   if(args.p_source!=='nbs'||args.p_records?.[0]?.value!=='12.34')throw Error('Invalid compiled NBS PDF/workbook result');
   fs.writeFileSync(${JSON.stringify(nbsReached)},'passed');return json(true);
  }
  if(rpc==='strip_fail')return json(true);
  if(url.pathname.endsWith('/strip_cache'))return json([]);
  if(url.pathname.endsWith('/app_operational_alerts'))return new Response(null,{status:201});
  if(rpc)return json(null);
  return json([]);
 }

 if(rpc==='app_check_rate_limit')return json([{allowed:true,retry_after:0}]);
 // Synthetic sealed positive credit: the real stage5 continuation dispatches
 // the compiled adapter; discovery and all grant boundaries have SQL coverage.
 if(rpc==='market_claim_daily_continuation')return json([]);
 if(rpc==='market_claim_published_import')return json([{trade_date:'2026-11-27',slot:'16:30',token:'10000000-0000-4000-8000-000000000001',recovery:false,coverpage_only:false}]);
 if(rpc==='strip_claim')return json(null);
 // The expected offline shares failure must return503 before any price import.
 if(rpc==='market_finish_scheduler_slot')return json(false);
 if(['market_claim_scheduler_slot','market_begin_ngx_request','market_admit_ngx_request','market_admit_ngx_document'].includes(rpc))return json('10000000-0000-4000-8000-000000000001');
 if(['market_end_ngx_request','market_finish_scheduler_slot','market_checkpoint_daily'].includes(rpc))return json(true);
 if(rpc==='market_put_ngx_document')return json(null);
 if(['market_bind_ngx_policy','market_mark_daily_document'].includes(rpc))return json(true);
 if(url.pathname.endsWith('/market_ngx_policy_jobs'))return json([{status:'ready',body_sha256:'16ceb5ee3e0dc13aa9adf31a3ebbe45a1d965b8c2b9f72eaf84e5911e140ed95',not_published:false}]);
 if(url.pathname.endsWith('/market_ngx_policy_cache'))return json([{body_base64:'VXNlci1hZ2VudDogKgpBbGxvdzogLwo=',body_sha256:'16ceb5ee3e0dc13aa9adf31a3ebbe45a1d965b8c2b9f72eaf84e5911e140ed95',etag:null,last_modified:null,not_published:false}]);
 if(url.pathname.endsWith('/market_daily_documents'))return json([]);
 if(url.pathname.endsWith('/strip_sources'))return json({enabled:false,stopped:false});
 if(url.pathname.endsWith('/market_strip_bundles'))return json(null);
 if(url.pathname.endsWith('/market_feature_flags'))return json([{enabled:true}]);
 if(url.pathname.endsWith('/market_calendar'))return json([{is_trading_day:true}]);
 if(url.pathname.endsWith('/market_instruments'))return json([] ,200,{'content-range':'*/0'});
 if(url.pathname.endsWith('/market_document_cache'))return json([]);
 if(url.pathname.endsWith('/market_daily_continuations'))return json([]);
 if(url.pathname.endsWith('/app_operational_alerts'))return new Response(null,{status:201});
 throw Error('Unexpected offline database request '+url.pathname);
};
`);
const listener=createServer();
await new Promise((resolve,reject)=>listener.once('error',reject).listen(0,'127.0.0.1',resolve));
const port=listener.address().port;
await new Promise(resolve=>listener.close(resolve));
const secret='pdf-runtime-test-only-'.padEnd(40,'x');
const server=spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',String(port)],{
 cwd:root,env:{...process.env,NODE_OPTIONS:`${process.env.NODE_OPTIONS??''} --import=${preload}`,NEXT_TELEMETRY_DISABLED:'1',VERCEL:'1',SUPABASE_URL:'https://supabase.runtime.invalid',SUPABASE_SERVICE_ROLE_KEY:'test-only-key',SUPABASE_PUBLISHABLE_KEY:'test-only-key',RATE_LIMIT_HASH_SECRET:secret,CRON_SECRET:secret},stdio:['ignore','pipe','pipe'],
});
let logs='';server.stdout.on('data',data=>{logs+=data;});server.stderr.on('data',data=>{logs+=data;});
try {
 let response;
 for(let attempt=0;attempt<100;attempt++){
  try {response=await fetch(`http://127.0.0.1:${port}/api/internal/stage5`,{headers:{authorization:`Bearer ${secret}`,'x-vercel-forwarded-for':'127.0.0.1'},signal:AbortSignal.timeout(1000)});break;}
  catch {if(server.exitCode!==null)break;await new Promise(resolve=>setTimeout(resolve,100));}
 }
 assert.ok(response,`Built server did not respond: ${logs}`);
 await response.text();
 assert.ok(existsSync(reached),`Actual compiled adapter never completed summary extraction: ${logs}`);
 assert.equal(response.status,503,'Offline test must stop before importing prices');
 assert.doesNotMatch(logs,/External network denied|Unexpected offline/);
 console.log('Actual compiled published-credit scheduler adapter: PDF extraction and date validation PASS (offline source/database stubs)');
} finally {
 server.kill('SIGTERM');
 await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},3000).unref();});
}
// A second real built request runs the NBS ZIP -> Buffer -> shared adapter
// path. Success is recognized only after actual PDF/workbook cross-validation.
const nbsListener=createServer();
await new Promise((resolve,reject)=>nbsListener.once('error',reject).listen(0,'127.0.0.1',resolve));
const nbsPort=nbsListener.address().port;
await new Promise(resolve=>nbsListener.close(resolve));
const nbsServer=spawn(process.execPath,[path.join(root,'node_modules/next/dist/bin/next'),'start','-H','127.0.0.1','-p',String(nbsPort)],{
 cwd:root,env:{...process.env,PDF_RUNTIME_MODE:'nbs',NODE_OPTIONS:`${process.env.NODE_OPTIONS??''} --import=${preload}`,NEXT_TELEMETRY_DISABLED:'1',VERCEL:'1',SUPABASE_URL:'https://supabase.runtime.invalid',SUPABASE_SERVICE_ROLE_KEY:'test-only-key',SUPABASE_PUBLISHABLE_KEY:'test-only-key',RATE_LIMIT_HASH_SECRET:secret,CRON_SECRET:secret},stdio:['ignore','pipe','pipe'],
});
let nbsLogs='';nbsServer.stdout.on('data',data=>{nbsLogs+=data;});nbsServer.stderr.on('data',data=>{nbsLogs+=data;});
try{
 let response;
 for(let attempt=0;attempt<100;attempt++){
  try{response=await fetch(`http://127.0.0.1:${nbsPort}/api/internal/stage5`,{headers:{authorization:`Bearer ${secret}`,'x-vercel-forwarded-for':'127.0.0.1'},signal:AbortSignal.timeout(2000)});break;}
  catch{if(nbsServer.exitCode!==null)break;await new Promise(resolve=>setTimeout(resolve,100));}
 }
 assert.ok(response,`Built NBS route unavailable: ${nbsLogs}`);await response.text();
 assert.ok(existsSync(nbsReached),`Actual compiled shared adapter did not validate ZIP-produced Buffer PDF: ${nbsLogs}`);
 console.log('Actual compiled NBS ZIP/Buffer PDF adapter and workbook cross-validation PASS (synthetic offline sources)');
}finally{
 nbsServer.kill('SIGTERM');
 await new Promise(resolve=>{if(nbsServer.exitCode!==null)return resolve();nbsServer.once('exit',resolve);setTimeout(()=>{nbsServer.kill('SIGKILL');resolve();},3000).unref();});
}
const sharedAdapter=ts.transpileModule(readFileSync(path.join(root,'lib/market/official-document.ts'),'utf8').replace("import 'server-only';",''),{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const traceRoutes=['ngx-eod','ngx-eod/manual','ngx-late-history','ngx-history','ngx-history/owner','ngx-history/recovery','fundamentals/primary','stage5'].map(route=>({route,trace:path.join(root,'.next/server/app/api/internal',route,'route.js.nft.json')}));
traceRoutes.push({route:'market-setup recovery action',trace:path.join(root,'.next/server/app/(protected)/market-setup/page.js.nft.json')});
traceRoutes.push({route:'market-import cached sector action',trace:path.join(root,'.next/server/app/(protected)/market-import/page.js.nft.json')});
for (const {route,trace} of traceRoutes) {
  const paths=JSON.parse(readFileSync(trace,'utf8')).files.map(file=>path.resolve(path.dirname(trace),file));
  for (const suffix of ['pdfjs-dist/legacy/build/pdf.mjs','pdfjs-dist/legacy/build/pdf.worker.mjs','pdfjs-dist/package.json','pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf','@napi-rs/canvas/index.js']) {
    assert.ok(paths.some(file=>file.endsWith(suffix)),`${route} trace missing ${suffix}`);
  }
  assert.ok(paths.some(file=>file.includes('/@napi-rs/canvas-') && file.endsWith('.node')),`${route} trace missing platform canvas binary`);
  const isolated=mkdtempSync(path.join(tmpdir(),'ngxwall-pdf-trace-'));
  try {
    for (const source of paths) {
      if (!source.includes('/node_modules/pdfjs-dist/') && !source.includes('/node_modules/@napi-rs/canvas')) continue;
      const destination=path.join(isolated,path.relative(root,source));
      mkdirSync(path.dirname(destination),{recursive:true});copyFileSync(source,destination);
    }
    writeFileSync(path.join(isolated,'shared-adapter.mjs'),sharedAdapter);
    const run=spawnSync(process.execPath,['--input-type=module','-e',`
      import fs from 'node:fs'; import path from 'node:path'; import {pathToFileURL} from 'node:url';
      const root=process.argv[1];
      const {extractOfficialPages,officialSummaryText}=await import(pathToFileURL(path.join(root,'shared-adapter.mjs')).href);
      const buffer=fs.readFileSync(process.argv[2]);
      for(const bytes of [buffer,new Uint8Array(buffer)]){
        const pages=await extractOfficialPages(bytes);
        if(pages.length<1||pages.length>60||!officialSummaryText(pages).trim())throw Error('Invalid shared adapter output');
        console.log(JSON.stringify({pages:pages.length,buffer:Buffer.isBuffer(bytes)}));
      }
    `,isolated,path.resolve(pdfPath)],{cwd:isolated,encoding:'utf8',timeout:30_000});
    assert.equal(run.status,0,`${route}: ${run.error?.message??''} ${run.stderr}`);
    assert.doesNotMatch(run.stdout+run.stderr,/Warning:|Cannot find module/);
    console.log(`${route}: traced-only PDF runtime PASS ${run.stdout.trim()}`);
  } finally {rmSync(isolated,{recursive:true,force:true});}
}
