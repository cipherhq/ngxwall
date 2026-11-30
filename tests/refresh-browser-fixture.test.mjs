import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareRefreshFixture,sourceCopies} from '../scripts/refresh_browser_fixture.mjs';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const hash=value=>createHash('sha256').update(value).digest('hex');
async function source(root){
 for(const [file]of sourceCopies){await mkdir(path.dirname(path.join(root,file)),{recursive:true});await copyFile(path.join(repo,file),path.join(root,file));}
 await copyFile(path.join(repo,'app/globals.css'),path.join(root,'app/globals.css'));await copyFile(path.join(repo,'package.json'),path.join(root,'package.json'));await mkdir(path.join(root,'tests/browser-fixture'),{recursive:true});
 const {readdir}=await import('node:fs/promises');for(const name of await readdir(path.join(repo,'tests/browser-fixture')))await copyFile(path.join(repo,'tests/browser-fixture',name),path.join(root,'tests/browser-fixture',name));
}
test('browser fixture consumes current source, isolates auth and removes external font fetching',async()=>{
 const base=await mkdtemp(path.join(os.tmpdir(),'ngxwall-generator-test-'));try{const input=path.join(base,'source'),out=path.join(base,'fixture');await source(input);const marker='// changed candidate source at generation time\n';const target=path.join(input,'components/auto-refresh.tsx');await writeFile(target,marker+await readFile(target,'utf8'));const manifest=await prepareRefreshFixture(input,out);
 assert.equal((await readFile(path.join(out,'components/auto-refresh.tsx'),'utf8')).startsWith(marker),true);for(const entry of manifest.filter(e=>!e.exception)){assert.equal(hash(await readFile(path.join(input,entry.source))),entry.sha256);assert.equal(hash(await readFile(path.join(out,entry.target))),entry.sha256);}
 assert.match(await readFile(path.join(out,'lib/auth/session.ts'),'utf8'),/fixture-owner@example.invalid/);assert.doesNotMatch(await readFile(path.join(out,'lib/auth/supabase.ts'),'utf8'),/createClient|SUPABASE|process\.env/);assert.doesNotMatch(await readFile(path.join(out,'app/globals.css'),'utf8'),/fonts\.googleapis/);assert.equal(manifest.filter(e=>e.exception).length,1);assert.match(await readFile(path.join(out,'app/(protected)/layout.tsx'),'utf8'),/AppShell/);assert.match(await readFile(path.join(out,'components/app-shell.tsx'),'utf8'),/AutoRefreshProvider/);
 }finally{await rm(base,{recursive:true,force:true});}
});
test('an unexpected external CSS asset fails fixture generation instead of weakening isolation',async()=>{
 const base=await mkdtemp(path.join(os.tmpdir(),'ngxwall-generator-external-'));try{const input=path.join(base,'source'),out=path.join(base,'fixture');await source(input);await writeFile(path.join(input,'app/globals.css'),"@import url('https://example.invalid/test.css');\n");await assert.rejects(()=>prepareRefreshFixture(input,out),/Unexpected external CSS asset/);}finally{await rm(base,{recursive:true,force:true});}
});
test('phone adapters preserve actual styles/layouts and fail when the production marker changes',async()=>{
 const base=await mkdtemp(path.join(os.tmpdir(),'ngxwall-phone-adapter-'));try{const input=path.join(base,'source'),out=path.join(base,'fixture');await source(input);await prepareRefreshFixture(input,out);
 for(const [file,id] of [['components/fixture-diagnostics.tsx','client-diagnostics'],['app/(protected)/screener/page.tsx','server-diagnostics'],['app/(protected)/alerts/page.tsx','server-diagnostics']])assert.ok((await readFile(path.join(out,file),'utf8')).includes(`<pre hidden id="${id}">`),`${file} diagnostics must be nonrendered instrumentation`);
 assert.deepEqual(await readFile(path.join(out,'app/visual-system.css')),await readFile(path.join(input,'app/visual-system.css')));assert.deepEqual(await readFile(path.join(out,'app/users/layout.tsx')),await readFile(path.join(input,'app/users/layout.tsx')));assert.match(await readFile(path.join(out,'app/(protected)/page.tsx'),'utf8'),/className="wall-topbar"><MarketStrip/);assert.doesNotMatch(await readFile(path.join(out,'app/users/page.tsx'),'utf8'),/addMember|changeMemberStatus|action=/);
 const wall=path.join(input,'app/(protected)/page.tsx');await writeFile(wall,(await readFile(wall,'utf8')).replace('className="wall-topbar"','className="changed-boundary"'));await assert.rejects(()=>prepareRefreshFixture(input,path.join(base,'rejected')),/Production route\/CSS boundary changed/);
 }finally{await rm(base,{recursive:true,force:true});}
});
