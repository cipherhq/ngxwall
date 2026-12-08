import test from 'node:test';import assert from 'node:assert/strict';
import {SECTIONS,sanitizeReportNumbers,normalizeReportTypography,validateReport} from '../lib/reports/policy.mjs';
const base=()=>({headline:{text:'A qualified report.',evidence:['news']},...Object.fromEntries(SECTIONS.map(s=>[s,[]]))});
const snapshot={cutoff:'2026-12-02T12:00:00Z',sources:[{id:'news',headline:'ALPHA results',summary:'Research context'}],knownSymbols:['ALPHA'],signals:[{symbol:'ALPHA',tradeDate:'2026-12-01',eligible:true,evidence:['news'],price:100.124,changePct:2.51,levels:{entry:100.124,stop:90.11,target1:115,target2:130},allowedActions:['buyNow']}]};
test('retains verifiable labeled amounts and allows rounded price and verified change',()=>{const c=base();c.buyNow=[{symbol:'ALPHA',text:'ALPHA price is ₦100.12 and change is 2.5%.',evidence:['news']}];const x=sanitizeReportNumbers(normalizeReportTypography(c),snapshot);assert.equal(x.diagnostics.length,0);assert.doesNotThrow(()=>validateReport(x.content,snapshot));});
test('drops only unsupported sentences and records field and token',()=>{const c=base();c.buyNow=[{symbol:'ALPHA',text:'ALPHA price is NGN 100.12. Forecast rises 777%. A supported qualitative statement.',evidence:['news']}];c.bull=[{text:'A second supported claim.',evidence:['news']},{text:'A third supported claim.',evidence:['news']},{text:'A fourth supported claim.',evidence:['news']}];const x=sanitizeReportNumbers(c,snapshot);assert.equal(x.content.buyNow[0].text,'ALPHA price is NGN 100.12. A supported qualitative statement.');assert.deepEqual(x.diagnostics,[{field:'buyNow[0].text',token:'777%'}]);assert.doesNotThrow(()=>validateReport(x.content,snapshot));});
test('rejects numeric headline and more than 30 percent failing claims',()=>{let c=base();c.headline.text='The gain was 999%.';assert.throws(()=>sanitizeReportNumbers(c,snapshot));c=base();c.bull=[{text:'Profit is 500.',evidence:['news']},{text:'Valid claim.',evidence:['news']}];assert.throws(()=>sanitizeReportNumbers(c,snapshot));});
test('does not match another issuer, unrelated value, or currency with percent',()=>{let c=base();c.buyNow=[{symbol:'ALPHA',text:'Revenue is 100.12.',evidence:['news']}];assert.throws(()=>sanitizeReportNumbers(c,snapshot));c.buyNow[0].text='ALPHA change is NGN 2.5%.';assert.throws(()=>sanitizeReportNumbers(c,snapshot));c.buyNow[0].text='ALPHA price is 777.';assert.throws(()=>validateReport(c,snapshot));});
test('retains cited snapshot-backed headline numbers and directional movement',()=>{const c=base();c.headline.text='ALPHA rose 2.5%.';assert.doesNotThrow(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));c.headline.text='ALPHA fell 2.5%.';assert.throws(()=>sanitizeReportNumbers(c,snapshot));c.headline.text='ALPHA price is 100.12.';assert.doesNotThrow(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));});

test('only the unsupported sentence is removed when next sentence begins lowercase',()=>{const c=base();c.buyNow=[{symbol:'ALPHA',text:'ALPHA price is 100.12. forecast rises 777%. still a supported statement.',evidence:['news']}];c.bull=[{text:'Another fact.',evidence:['news']},{text:'Another fact.',evidence:['news']},{text:'Another fact.',evidence:['news']}];const x=sanitizeReportNumbers(c,snapshot);assert.equal(x.content.buyNow[0].text,'ALPHA price is 100.12. still a supported statement.');});

test('checks comma-formatted market values against the same stock',()=>{const s={...snapshot,signals:[{...snapshot.signals[0],price:1234.5}]};const c=base();c.buyNow=[{symbol:'ALPHA',text:'ALPHA price is NGN 1,234.50.',evidence:['news']}];assert.doesNotThrow(()=>validateReport(sanitizeReportNumbers(c,s).content,s));c.buyNow[0].text='ALPHA price is NGN 1,299.50.';assert.throws(()=>sanitizeReportNumbers(c,s));});

test('does not treat a magnitude suffix or partial decimal as the frozen price',()=>{const s={...snapshot,signals:[{...snapshot.signals[0],price:100}]};const c=base();for(const text of ['ALPHA price is 100m.','ALPHA price is 100.00009.','ALPHA purchaseprice is 100.']){c.headline.text=text;assert.throws(()=>sanitizeReportNumbers(c,s));}});

test('a mover alone cannot bind an unrelated citation; frozen signal evidence can',()=>{const mover={symbol:'BETA',tradeDate:'2026-12-01',price:9.25,changePct:-2.4};const s={...snapshot,knownSymbols:['ALPHA','BETA'],movers:[mover]};const c=base();c.headline.text='BETA price is 9.25 and fell 2.4%.';assert.throws(()=>sanitizeReportNumbers(c,s));s.signals=[...snapshot.signals,{...mover,eligible:false,evidence:['news'],levels:null,allowedActions:[]}];assert.doesNotThrow(()=>validateReport(sanitizeReportNumbers(c,s).content,s));c.headline.text='BETA price is 9.50.';assert.throws(()=>sanitizeReportNumbers(c,s));c.headline.text='ALPHA and BETA price is 9.25.';assert.throws(()=>sanitizeReportNumbers(c,s));c.headline.text='BETA price is 9.25.';c.headline.evidence=[];assert.throws(()=>sanitizeReportNumbers(c,s));});

test('commas in ordinary prose survive and long numeric tokens remain exact',()=>{const c=base();c.headline.text='Supply, demand, and pricing remain uncertain.';c.bull=[{text:'Research remains cautious. A value of 12.34567890123456789 appeared.',evidence:['news']},{text:'First supported claim.',evidence:['news']},{text:'Second supported claim.',evidence:['news']},{text:'Third supported claim.',evidence:['news']}];const result=sanitizeReportNumbers(c,snapshot);assert.equal(result.content.headline.text,c.headline.text);assert.equal(result.content.bull[0].text,'Research remains cautious.');assert.deepEqual(result.diagnostics,[{field:'bull[0].text',token:'12.34567890123456789'}]);assert.doesNotThrow(()=>validateReport(result.content,snapshot));});

test('exact decimal rounding boundaries match the frozen fact without floating slack',()=>{const c=base();c.headline.text='ALPHA price is 100.12.';for(const [price,valid] of [[100.125,true],[100.12500000001,false],[100.115,true],[100.11499999999,false]]){const s={...snapshot,signals:[{...snapshot.signals[0],price}]};if(valid)assert.doesNotThrow(()=>sanitizeReportNumbers(c,s));else assert.throws(()=>sanitizeReportNumbers(c,s));}});

test('ticker and numeric punctuation do not prevent snapshot binding',()=>{const c=base();for(const text of ['ALPHA. Price is 100.12.','ALPHA, price is 100.12.','ALPHA: price is 100.12.','ALPHA price is 100.12, with demand steady.']){c.headline.text=text;assert.doesNotThrow(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));}c.headline.text='ALPHA price is 100.12,5.';assert.throws(()=>sanitizeReportNumbers(c,snapshot));});

test('many invalid sentences retain every exact diagnostic',()=>{const c=base();for(const section of SECTIONS.filter(s=>!['buyNow','trim','sellWatch','hold','calendar','scorecard'].includes(s)))c[section]=Array.from({length:8},()=>({text:'1. '.repeat(190),evidence:['news']}));let error;try{sanitizeReportNumbers(c,snapshot)}catch(e){error=e;}assert.ok(error);assert.equal(error.numericDiagnostics.length,7600);assert.ok(error.numericDiagnostics.every(d=>d.token==='1'));});

test('separate rejected sentences retain both field and exact offending token',()=>{const c=base();c.bull=[{text:'Research remains cautious. Forecast 777. Projection 888.',evidence:['news']},...Array.from({length:3},()=>({text:'A supported claim.',evidence:['news']}))];const result=sanitizeReportNumbers(c,snapshot);assert.deepEqual(result.diagnostics,[{field:'bull[0].text',token:'777'},{field:'bull[0].text',token:'888'}]);assert.equal(result.content.bull[0].text,'Research remains cautious.');});

test('rejects unsupported currency and magnitude words following a numeric fact',()=>{const c=base();for(const text of ['ALPHA price is 100.12 euros.','ALPHA price is 100.12 USD.','ALPHA price is 100.12 billion.','ALPHA price is 100.12 units.','ALPHA price is 100.12, euros.','ALPHA price is 100.12 and the currency is euros.']){c.headline.text=text;assert.throws(()=>sanitizeReportNumbers(c,snapshot),text);}for(const text of ['ALPHA price is NGN 100.12.','ALPHA price is 100.12, with demand steady.','ALPHA price is 100.12 during trading.','ALPHA rose 2.5%.']){c.headline.text=text;assert.doesNotThrow(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot),text);}c.headline.text='ALPHA price is 100.12 today.';assert.throws(()=>sanitizeReportNumbers(c,snapshot));assert.doesNotThrow(()=>sanitizeReportNumbers(c,{...snapshot,cutoff:'2026-12-01T20:00:00Z'}));});

test('numeric facts require a dated, present, recent frozen price',()=>{const c=base();c.headline.text='ALPHA price is 100.12.';for(const change of [{tradeDate:'2020-01-01'},{tradeDate:'2026-12-03'},{tradeDate:'2026-02-30'},{price:null}]){const s={...snapshot,signals:[{...snapshot.signals[0],...change}]};assert.throws(()=>sanitizeReportNumbers(c,s));}assert.doesNotThrow(()=>sanitizeReportNumbers(c,snapshot));});

test('isolated unsupported context wording is removed within the joint rejection budget',()=>{
 const c=base(), claim=text=>({text,evidence:['news']});
 c.whatChanged=['Oil climbed.','One billion shares traded.','Banks rose.','Demand softened.'].map(claim);
 const x=sanitizeReportNumbers(c,snapshot);
 assert.deepEqual(x.wordingFields,['whatChanged[1].text']);
 assert.equal(validateReport(x.content,snapshot).whatChanged.length,3);
 c.whatChanged[2]=claim('Unverified 789%.');
 assert.throws(()=>sanitizeReportNumbers(c,snapshot));
 c.whatChanged[2]=claim('Banks rose.');
 c.whatChanged[1].evidence=['unknown'];
 assert.throws(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));
});

test('scenario wording omissions share the 30% cap while actions and headline stay strict',()=>{
 const claim=text=>({text,evidence:['news']});
 for(const section of ['bull','base','bear','risks']){
  const c=base();c.whatChanged=['Banks rose.','Oil fell.','Demand held.'].map(claim);
  c[section]=[claim('If shares recover, sentiment may rise.')];
  const x=sanitizeReportNumbers(c,snapshot);
  assert.deepEqual(x.wordingFields,[section+'[0].text']);
  assert.deepEqual(validateReport(x.content,snapshot)[section],[]);
  c.whatChanged[0]=claim('One billion shares.');
  assert.throws(()=>sanitizeReportNumbers(c,snapshot));
  c.whatChanged[0]=claim('Banks rose.');
  c[section][0].evidence=['unknown'];
  assert.throws(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));
 }
 const c=base();c.headline=claim('One billion shares.');
 assert.throws(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));
 c.headline=claim('Banks rose.');c.buyNow=[{...claim('Buy shares.'),symbol:'ALPHA'}];
 assert.throws(()=>validateReport(sanitizeReportNumbers(c,snapshot).content,snapshot));
});

test('scenario grammar keeps dates and amounts out while full index names remain usable',async()=>{
 const {reportOutputSchema}=await import('../lib/reports/policy.mjs');
 for(const section of ['bull','base','bear']){
  const pattern=new RegExp(reportOutputSchema().properties[section].items.properties.text.pattern);
  assert.ok(pattern.test('If energy stabilizes, sentiment may recover.'));
  assert.ok(!pattern.test('If gains reach 12%, buyers may return.'));
  const report=base();report[section]=[{text:'If the NGX All-Share Index recovers, demand may rise.',evidence:['news']}];
  const x=sanitizeReportNumbers(normalizeReportTypography(report),snapshot);
  assert.equal(validateReport(x.content,snapshot)[section][0].text,'If the NGX broad market index recovers, demand may rise.');
  report[section][0].text='One billion shares.';
  assert.throws(()=>sanitizeReportNumbers(normalizeReportTypography(report),snapshot),e=>e.reportReason==='claim_limit');
 }
});
