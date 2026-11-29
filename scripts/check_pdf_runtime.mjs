// Run after next build: verify the deployed route traces, then parse a PDF in
// an isolated copy containing only those traced PDF runtime dependencies.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root=process.cwd();
const fixtureDirectory=mkdtempSync(path.join(tmpdir(),'ngxwall-pdf-fixture-'));
process.on('exit',()=>rmSync(fixtureDirectory,{recursive:true,force:true}));
const pdfPath=process.argv[2]??path.join(fixtureDirectory,'fixture.pdf');
if (!process.argv[2]) {
  const stream='BT /F1 12 Tf 50 750 Td (NGX PDF runtime fixture) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let pdf='%PDF-1.4\n';const offsets=[0];
  objects.forEach((object,index)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
  const xref=Buffer.byteLength(pdf);
  pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  writeFileSync(pdfPath,pdf);
}
for (const route of ['ngx-eod','ngx-eod/manual']) {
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
