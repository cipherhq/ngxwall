// Run after next build: verify the deployed route traces, then parse a PDF in
// an isolated copy containing only those traced PDF runtime dependencies.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';

const root=process.cwd();
const fixtureDirectory=mkdtempSync(path.join(tmpdir(),'ngxwall-pdf-fixture-'));
process.on('exit',()=>rmSync(fixtureDirectory,{recursive:true,force:true}));
const pdfPath=process.argv[2]??path.join(fixtureDirectory,'fixture.pdf');
if (!process.argv[2]) {
  const stream='BT /F1 12 Tf 50 750 Td (Prices for Securities Traded as of 27/11/2026) Tj 0 -18 Td (Printed 27/11/2026 16:08:53.053) Tj 0 -18 Td (Price List \\(Equities\\)) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let pdf='%PDF-1.4\n';const offsets=[0];
  objects.forEach((object,index)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const xref=Buffer.byteLength(pdf);
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(pdfPath,pdf);
}

// Exercise the actual built scheduler route and adapter, not merely PDF.js.
// The preload freezes a valid slot, supplies synthetic DB responses, and denies
// all external traffic. Reaching the shares-download stub proves the compiled
// adapter extracted and validated the summary's date successfully.
const preload=path.join(fixtureDirectory,'offline-runtime.mjs');
const reached=path.join(fixtureDirectory,'compiled-extraction-passed');
writeFileSync(preload,`
import fs from 'node:fs';
const NativeDate=Date;
globalThis.Date=class extends NativeDate {constructor(...args){super(...(args.length?args:['2026-11-27T15:30:00Z']));}static now(){return new NativeDate('2026-11-27T15:30:00Z').getTime();}static parse(value){return NativeDate.parse(value);}static UTC(...args){return NativeDate.UTC(...args);}};
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json',...headers}});
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==='string'||input instanceof URL?input:input.url);
 if(url.hostname==='doclib.ngxgroup.com') {
   if(url.pathname.includes('DAILY%20SUMMARY'))return new Response(fs.readFileSync(${JSON.stringify(path.resolve(pdfPath))}),{headers:{'content-type':'application/pdf'}});
   if(url.pathname.includes('SHARES%20OUTSTANDING')){fs.writeFileSync(${JSON.stringify(reached)},'passed');throw Error('OFFLINE_EXPECTED_SHARES_STOP');}
   throw Error('Unexpected offline source URL');
 }
 if(url.hostname!=='supabase.runtime.invalid')throw Error('External network denied by PDF runtime test');
 const rpc=url.pathname.split('/rpc/')[1];
 if(rpc==='app_check_rate_limit')return json([{allowed:true,retry_after:0}]);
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
  try {response=await fetch(`http://127.0.0.1:${port}/api/internal/ngx-eod`,{headers:{authorization:`Bearer ${secret}`,'x-vercel-forwarded-for':'127.0.0.1'},signal:AbortSignal.timeout(1000)});break;}
  catch {if(server.exitCode!==null)break;await new Promise(resolve=>setTimeout(resolve,100));}
 }
 assert.ok(response,`Built server did not respond: ${logs}`);
 await response.text();
 assert.ok(existsSync(reached),`Actual compiled adapter never completed summary extraction: ${logs}`);
 assert.equal(response.status,503,'Offline test must stop before importing prices');
 assert.doesNotMatch(logs,/External network denied|Unexpected offline/);
 console.log('Actual compiled scheduler adapter: PDF extraction and date validation PASS (offline source/database stubs)');
} finally {
 server.kill('SIGTERM');
 await new Promise(resolve=>{if(server.exitCode!==null)return resolve();server.once('exit',resolve);setTimeout(()=>{server.kill('SIGKILL');resolve();},3000).unref();});
}
for (const route of ['ngx-eod','ngx-eod/manual','ngx-history','ngx-history/owner','stage5']) {
  const trace=path.join(root,'.next/server/app/api/internal',route,'route.js.nft.json');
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
    const run=spawnSync(process.execPath,['--input-type=module','-e',`
      import fs from 'node:fs'; import path from 'node:path'; import {pathToFileURL} from 'node:url';
      const root=process.argv[1];
      const {getDocument}=await import(pathToFileURL(path.join(root,'node_modules/pdfjs-dist/legacy/build/pdf.mjs')).href);
      const task=getDocument({data:new Uint8Array(fs.readFileSync(process.argv[2])),disableFontFace:true,useSystemFonts:false,stopAtErrors:true,standardFontDataUrl:path.join(root,'node_modules/pdfjs-dist/standard_fonts/')});
      try {
        const pdf=await task.promise; if(pdf.numPages<1||pdf.numPages>60)throw Error('Invalid pages');
        const first=await(await pdf.getPage(1)).getTextContent();
        if(!first.items.some(item=>'str' in item&&item.str.trim()))throw Error('No extracted text');
        console.log(JSON.stringify({pages:pdf.numPages,firstText:first.items.filter(item=>'str' in item&&item.str.trim()).slice(0,2).map(item=>item.str)}));
      } finally {await task.destroy();}
    `,isolated,path.resolve(pdfPath)],{encoding:'utf8',timeout:30_000});
    assert.equal(run.status,0,`${route}: ${run.error?.message??''} ${run.stderr}`);
    assert.doesNotMatch(run.stdout+run.stderr,/Warning:|Cannot find module/);
    console.log(`${route}: traced-only PDF runtime PASS ${run.stdout.trim()}`);
  } finally {rmSync(isolated,{recursive:true,force:true});}
}
