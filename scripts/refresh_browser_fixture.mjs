import {createHash} from 'node:crypto';
import {mkdir,readFile,symlink,writeFile} from 'node:fs/promises';
import path from 'node:path';

export const sourceCopies=[
 ['app/users/layout.tsx'],['app/(protected)/page.tsx','fixture/source-wall.tsx.txt'],['app/users/page.tsx','fixture/source-users.tsx.txt'],['components/market-strip.tsx'],['lib/market-strip/display.d.mts'],
 ['components/auto-refresh.tsx'],['lib/refresh/coordinator.mjs'],['lib/refresh/coordinator.d.mts'],['lib/refresh/server.tsx'],['lib/refresh/read-state.ts'],
 ['app/(protected)/screener/page.tsx','fixture/screener.tsx'],['app/layout.tsx'],['app/visual-system.css'],['app/(protected)/layout.tsx'],['app/(protected)/error.tsx'],['app/error.tsx'],['app/global-error.tsx'],
 ['components/app-shell.tsx'],['components/navigation-links.tsx'],['components/navigation.mjs'],['components/navigation.d.mts'],['components/market-ui.tsx'],['components/market-heatmap.tsx'],['components/empty-copy.mjs'],['components/refresh-error.tsx'],['postcss.config.mjs'],['lib/market/heatmap.mjs'],['lib/market/heatmap.d.mts'],['lib/market/validation.mjs'],['lib/market/validation.d.mts'],
];
const templates={
 'provider.ts.txt':'lib/market/provider.ts',
 'wall.tsx.txt':'app/(protected)/page.tsx','users.tsx.txt':'app/users/page.tsx',
 'state.ts.txt':'fixture/state.ts','queries.ts.txt':'lib/market/queries.ts','session.ts.txt':'lib/auth/session.ts','supabase.ts.txt':'lib/auth/supabase.ts','diagnostics.tsx.txt':'components/fixture-diagnostics.tsx',
 'screener.tsx.txt':'app/(protected)/screener/page.tsx','actions.ts.txt':'fixture/actions.ts','alerts.tsx.txt':'app/(protected)/alerts/page.tsx','control.ts.txt':'app/api/fixture-control/route.ts',
};
const sha=value=>createHash('sha256').update(value).digest('hex');
export async function prepareRefreshFixture(repoRoot,fixtureRoot){
 const manifest=[];
 const wall=await readFile(path.join(repoRoot,'app/(protected)/page.tsx'),'utf8'),users=await readFile(path.join(repoRoot,'app/users/page.tsx'),'utf8'),layout=await readFile(path.join(repoRoot,'app/layout.tsx'),'utf8');
 if(!wall.includes('className="wall-topbar"><MarketStrip cells={strip}/><RefreshForm')||!wall.includes("withRefreshReceipt(Wall,'/')")||!users.includes("withRefreshReceipt(UsersPage,'/users')")||layout.indexOf("import './globals.css'")>=layout.indexOf("import './visual-system.css'"))throw Error('Production route/CSS boundary changed; review phone fixture adapters');

 const put=async(file,content)=>{await mkdir(path.dirname(path.join(fixtureRoot,file)),{recursive:true});await writeFile(path.join(fixtureRoot,file),content);};
 await mkdir(fixtureRoot,{recursive:true});
 for(const [source,target=source] of sourceCopies){const content=await readFile(path.join(repoRoot,source));await put(target,content);const actual=await readFile(path.join(fixtureRoot,target));if(sha(content)!==sha(actual))throw Error(`Fixture source mismatch: ${source}`);manifest.push({source,target,sha256:sha(content)});}
 const originalCSS=await readFile(path.join(repoRoot,'app/globals.css'),'utf8');
 const css=originalCSS.replace(/^@import\s+url\(["']https:\/\/fonts\.googleapis\.com[^\n]*\);\s*\n?/,'');
 if(/(?:https?:)?\/\//i.test(css))throw Error('Unexpected external CSS asset in browser fixture');
 await put('app/globals.css',css);
 manifest.push({source:'app/globals.css',target:'app/globals.css',sha256:sha(css),originalSha256:sha(originalCSS),exception:'Only the external Google Fonts import is removed; no external assets are fetched.'});
 for(const [source,target] of Object.entries(templates))await put(target,await readFile(path.join(repoRoot,'tests/browser-fixture',source)));
 const pkg=JSON.parse(await readFile(path.join(repoRoot,'package.json'),'utf8'));
 await put('package.json',JSON.stringify({name:'ngxwall-isolated-browser-fixture',private:true,dependencies:{next:pkg.dependencies.next,react:pkg.dependencies.react,'react-dom':pkg.dependencies['react-dom']}},null,2));
 await put('tsconfig.json',JSON.stringify({compilerOptions:{target:'ES2022',lib:['dom','dom.iterable','esnext'],allowJs:true,skipLibCheck:true,strict:true,noEmit:true,esModuleInterop:true,module:'esnext',moduleResolution:'bundler',resolveJsonModule:true,isolatedModules:true,jsx:'react-jsx',plugins:[{name:'next'}],paths:{'@/*':['./*']}},include:['next-env.d.ts','**/*.ts','**/*.tsx','.next/types/**/*.ts'],exclude:['node_modules']},null,2));
 await put('next.config.mjs',"export default {reactStrictMode:false,poweredByHeader:false,experimental:{cpus:2}};\n");
 await symlink(path.join(repoRoot,'node_modules'),path.join(fixtureRoot,'node_modules'),'dir');
 await put('fixture-source-manifest.json',JSON.stringify(manifest,null,2));
 return manifest;
}
