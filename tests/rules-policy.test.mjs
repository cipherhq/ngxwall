import test from 'node:test';import assert from 'node:assert/strict';
import{DEFAULT_RULES,validateRules,parseRulesForm,parseFundamental,safeSourceUrl}from '../lib/rules/policy.mjs';
import{calculateSize}from '../lib/rules/sizing.mjs';
const signal={eligible:true,stale:false,market:'NGX',currency:'NGN',sector:'Banking',positiveVolume:true,entry:'10.0000',avgDailyValue:'100000000.0000'};
const snapshot={equity:'10000000',cash:'6000000',positionExposure:'0',sectorExposure:'1000000',coreExposure:'3000000',satelliteExposure:'1000000',drawdown:'0',bucket:'satellite'};
test('rules defaults retain approved strategy and reject unknown/inconsistent/binary values',()=>{
 assert.deepEqual(validateRules(DEFAULT_RULES),DEFAULT_RULES);assert.equal(DEFAULT_RULES.stopPct,10);for(const patch of[{x:1},{cashAllocation:9},{maxCorePosition:5},{maxSector:10},{stopPct:7.99},{target2Pct:10},{haltDrawdown:10},{riskPerTrade:Infinity},{timeStopWeeks:1.5},{pauseNewTrades:'false'}])assert.throws(()=>validateRules({...DEFAULT_RULES,...patch}));assert.equal(validateRules({...DEFAULT_RULES,riskPerTrade:1.1}).riskPerTrade,1.1);
 const f=new FormData();for(const[k,v]of Object.entries(DEFAULT_RULES))f.set(k,String(v));assert.deepEqual(parseRulesForm(f),DEFAULT_RULES);f.append('stopPct','9');assert.throws(()=>parseRulesForm(f));
});
test('fundamentals require real date assertion bounded positive PE and safe provenance; never fetch',()=>{
 const form=()=>{const f=new FormData();for(const[k,v]of Object.entries({symbol:'TEST',pe:'4.5',dividendYield:'0',asOf:'2026-11-27',sourceUrl:'https://issuer.example/report.pdf',asserted:'yes'}))f.set(k,v);return f;};
 assert.equal(parseFundamental(form(),'2026-11-29').dividendYield,0);
 for(const[k,v]of[['pe','0'],['asOf','2026-12-01'],['asOf','2026-02-30'],['asserted','no'],['symbol','unknown'],['pe','Infinity'],['sourceUrl','javascript:alert(1)']]){const f=form();f.set(k,v);assert.throws(()=>parseFundamental(f,'2026-11-29'));}
 for(const url of['https://u:p@example.com','https://example.com/#secret','https://example.com/\nhi','https://example.com/<x>','http://example.com','https://example.com\\evil'])assert.throws(()=>safeSourceUrl(url));
});
test('private sizing floors whole shares at minimum cap with separate personal stop and no fee fiction',()=>{
 const r=calculateSize(snapshot,DEFAULT_RULES,signal);assert.equal(r.shares,'60000');assert.equal(r.personalStop,'9.0000');assert.equal(r.notional,'600000.0000');assert.equal(r.actualRisk,'60000.0000');assert.equal(r.feesIncluded,false);
 assert.equal(calculateSize(snapshot,{...DEFAULT_RULES,stopPct:8},signal).personalStop,'9.2000');
 const half=calculateSize({...snapshot,drawdown:'10'},DEFAULT_RULES,signal);assert.equal(half.riskBudget,'50000.0000');assert.equal(half.shares,'50000');assert.equal(calculateSize({...snapshot,drawdown:'15'},DEFAULT_RULES,signal).shares,'0');assert.equal(calculateSize(snapshot,{...DEFAULT_RULES,pauseNewTrades:true},signal).shares,'0');
 assert.equal(calculateSize({...snapshot,cash:'1000000',coreExposure:'6000000',satelliteExposure:'3000000'},DEFAULT_RULES,signal).shares,'0');
});
test('sizing refuses unknown or inconsistent portfolio, stale history, overflows and unsupported units',()=>{
 for(const patch of[{equity:'NaN'},{cash:'-1'},{cash:'10000000.01'},{positionExposure:'2000000',satelliteExposure:'1000000'},{coreExposure:'9000000'},{sectorExposure:''},{drawdown:'-10'},{equity:'10000000000000'},{cash:'1.001'}])assert.throws(()=>calculateSize({...snapshot,...patch},DEFAULT_RULES,signal));
 for(const patch of[{eligible:false},{stale:true},{sector:null},{positiveVolume:false},{currency:'USD'},{avgDailyValue:'0'},{entry:'0'}])assert.throws(()=>calculateSize(snapshot,DEFAULT_RULES,{...signal,...patch}));
 const tight=calculateSize({...snapshot,positionExposure:'599999.99'},DEFAULT_RULES,{...signal,entry:'10.0001'});assert.equal(tight.shares,'0');
});
test('every remaining cap binds independently and fractional prices never round quantity upward',()=>{
 const plain={...DEFAULT_RULES,maxSatellitePosition:30,maxCorePosition:30,maxSector:100,riskPerTrade:10,maxDailyValue:100,cashAllocation:0,coreAllocation:60,satelliteAllocation:40};
 const account={...snapshot,cash:'5000000',coreExposure:'3000000',satelliteExposure:'2000000',sectorExposure:'2000000'};
 assert.equal(calculateSize({...account,positionExposure:'2999999',sectorExposure:'3000000',satelliteExposure:'3000000',coreExposure:'2000000'},plain,signal).caps.position,'0');
 assert.equal(calculateSize({...account,sectorExposure:'9999999'},plain,signal).caps.sector,'0');
 assert.equal(calculateSize({...account,satelliteExposure:'3999999',coreExposure:'1000000'},plain,signal).caps.allocation,'0');
 assert.equal(calculateSize({...account,cash:'9.99'},plain,signal).caps.cash,'0');
 assert.equal(calculateSize(account,plain,{...signal,avgDailyValue:'9.9999'}).caps.liquidity,'0');
 const r=calculateSize({...account,cash:'100.00'},plain,{...signal,entry:'3.3333'});assert.equal(r.shares,'30');assert.equal(r.notional,'99.9990');
 assert.equal(DEFAULT_RULES.target1Pct,15);assert.equal(DEFAULT_RULES.target2Pct,30);assert.equal(DEFAULT_RULES.trailingPct,10);
});
