import test from 'node:test';
import assert from 'node:assert/strict';
import {harness,populated} from './stage7-ui.test.mjs';

const fields=['sector','cap_min','cap_max','price_min','price_max','change_min','change_max','volume_min','pe_min','pe_max','yield_min','position','within_pct','score_min','sentiment','liquid'];
const form=html=>html.match(/<form class="screener-form"[^>]*>([\s\S]*?)<\/form>/)[1];
const isOpen=html=>/<details class="advanced-filters" open=""/.test(html);
const hidden=(html,name)=>[...form(html).matchAll(/<input\b[^>]*>/g)].map(m=>m[0]).filter(s=>s.includes('type="hidden"')&&s.includes(`name="${name}"`));
export function marketFixture(disabled=false){const f=populated();f.market.prices=[{...f.market.prices[0],sector:'Banking',marketCap:1000000,volume:1000,avgVolume20:500,pe:8,dividendYield:6,high52:120,low52:80,score:81,sentiment:'positive',liquid:true,momentum20Pct:5}];if(disabled)for(const key of ['sector','marketCap','avgVolume20','pe','dividendYield','high52','low52','score','sentiment','liquid'])f.market.prices[0][key]=null;return f;}
const render=(params={},disabled=false)=>harness(marketFixture(disabled)).page('app/(protected)/screener/page.tsx',params);

test('only own scalar nonblank recognized advanced values open the native disclosure',async()=>{
 for(const params of [{},{q:'ALPHA',preset:'score',view:'heatmap'},{...Object.fromEntries(fields.map(k=>[k,''])),q:'ALPHA'},{...Object.fromEntries(fields.map(k=>[k,'  \t']))},{unknown:'1',constructor:'1',toString:'1'},{price_min:['0']}])assert.equal(isOpen(await render(params)),false);
 assert.equal(isOpen(await render(Object.assign(Object.create({price_min:'0'}),{q:'ALPHA'}))),false);
 for(const key of fields)assert.equal(isOpen(await render({[key]:'0'})),true,key);
});
test('active preset/view and enabled advanced fields remain single successful controls',async()=>{
 const html=await render({q:'ALPHA',price_min:'0',price_max:'120',sector:'Banking',preset:'score',view:'heatmap'});
 assert.equal(isOpen(html),true);assert.equal(hidden(html,'preset').length,1);assert.match(hidden(html,'preset')[0],/value="score"/);assert.match(hidden(html,'view')[0],/value="heatmap"/);
 for(const key of ['price_min','price_max','sector'])assert.equal(hidden(html,key).length,0,key);
 assert.match(form(html),/name="price_min"[^>]*value="0"/);assert.match(form(html),/name="price_max"[^>]*value="120"/);assert.match(form(html),/<option value="Banking" selected="">Banking/);
 assert.equal(hidden(await render({preset:'constructor'}),'preset').length,0);assert.equal(hidden(await render({preset:['score']}),'preset').length,0);assert.equal(hidden(await render(Object.create({preset:'score'})),'preset').length,0);
});
test('disabled active controls retain exactly one hidden value without broadening result filters',async()=>{
 const params={q:'ALPHA',sector:'Banking',cap_min:'0',volume_min:'1',pe_min:'0',pe_max:'10',yield_min:'0',position:'high',within_pct:'5',score_min:'0',sentiment:'positive',liquid:'yes',preset:'dividend',view:'table'};
 const html=await render(params,true);assert.equal(isOpen(html),true);assert.match(html,/No stocks match these filters/);
 for(const [key,value] of Object.entries(params).filter(([key])=>fields.includes(key))){assert.equal(hidden(html,key).length,1,key);assert.ok(hidden(html,key)[0].includes(`value="${value}"`));}
 assert.equal(hidden(await render({pe_min:'  ',unknown:'0'},true),'pe_min').length,0);
 assert.equal(hidden(await render({pe_min:['1']},true),'pe_min').length,0);
});
test('query text stays escaped and unrelated keys never become successful hidden controls',async()=>{
 const html=await render({q:'<img src=x onerror=alert(1)>',pe_min:'"><script>alert(1)</script>',unknown:'secret'},true);
 assert.doesNotMatch(html,/<script>alert|<img src=x/);assert.match(html,/&lt;script&gt;/);assert.equal(hidden(html,'unknown').length,0);assert.match(html,/href="\/screener" class="text-link">Clear/);
});

test('an active sector missing from a populated dropdown remains selected and does not broaden results',async()=>{
 const html=await render({q:'ALPHA',sector:'Telecom'});assert.equal(isOpen(html),true);assert.match(html,/<option value="Telecom" selected="">Telecom · Unavailable in current data<\/option>/);assert.equal(hidden(html,'sector').length,0);assert.match(html,/No stocks match these filters/);
 const escaped=await render({sector:'"><script>alert(1)</script>'});assert.doesNotMatch(escaped,/<script>alert/);assert.match(escaped,/&lt;script&gt;/);
});
test('trading sample, reward and owner-only historical results remain distinct',async()=>{
 const f=marketFixture(),p=f.market.prices[0];f.user.role='member';
 Object.assign(p,{plan:{entry:10,stop:9,target1:12},observed:19,priceWindow:{min:8,max:12,count:56,five:10},qualifies:true});
 f.facts=[{symbol:p.symbol,facts:{eps:3,book:7,pe:11,period:'Q1-2026',source:'Proshare',date:'2026-04-10',kind:'Filed'}}];
 const render=async params=>harness(f).page('app/(protected)/screener/page.tsx',params);
 const trading=await render({});
 assert.match(trading,/19\/20 sessions/);assert.match(trading,/56\/60 closes/);assert.match(trading,/Candidate/);
 assert.doesNotMatch(await render({horizon:'invest'}),/Q1-2026/);
 assert.ok(!f.calls.some(c=>c[0]==='facts'));
 f.user.role='owner';const investing=await render({horizon:'invest'});
 assert.match(investing,/Q1-2026/);assert.match(investing,/Historical P\/E/);assert.doesNotMatch(investing,/Candidate/);
});

test('Investo lookup follows the visible investment page and exact search even without scores',async()=>{
 const f=marketFixture(),base=f.market.prices[0];
 f.market.prices=Array.from({length:7},(_,n)=>({...base,symbol:'TEST'+n,score:null,plan:null}));
 const render=async params=>harness(f).page('app/(protected)/screener/page.tsx',{horizon:'invest',...params});
 const html=await render({page:'2'});
 assert.match(html,/TEST6/);assert.doesNotMatch(html,/TEST0/);
 assert.deepEqual(Array.from(f.calls.filter(c=>c[0]==='facts').at(-1)[1]),['TEST5','TEST6']);
 await render({q:'TEST3',page:'999'});
 assert.deepEqual(Array.from(f.calls.filter(c=>c[0]==='facts').at(-1)[1]),['TEST3']);
});
