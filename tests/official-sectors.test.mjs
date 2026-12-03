import test from 'node:test';import assert from 'node:assert/strict';
import {officialSectorFor,parseOfficialSectorEvidence} from '../lib/market/official-sectors.mjs';
const date='2026-11-27',header=s=>`S/N ${s} MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME`;
function fixture(sections){const names=new Map(),symbols=new Set(),rows=[];for(const [i,section]of sections.entries()){const symbol=`S${i}`,name=`SYNTHETIC COMPANY ${String.fromCharCode(65+i)} PLC`;names.set(name,[{symbol,sector:'Old wrong metadata'}]);symbols.add(symbol);rows.push(`${section}\n${i+1} ${name} 1.00 2.00 - 1 10`);}return {text:`Prices for Securities Traded as of 27/11/2026\nPrinted 27/11/2026 16:05:00.000\nPrice List (Equities)\nPRICES FOR MAIN BOARD SECURITIES\n${rows.join('\n')}\nPRICES FOR MUTUAL FUND SECURITIES\nEQUITIES TOTALS ${rows.length} ${rows.length*10}`,names,symbols};}
function parse(sections){const f=fixture(sections);return parseOfficialSectorEvidence(f.text,date,f.names,f.symbols);}
test('only reviewed exact parent/subsection pairs classify; actual natural-resource chemicals stays unknown',()=>{
 const pairs=[['FINANCIAL SERVICES','BANKING','Banking'],['FINANCIAL SERVICES','MICRO-FINANCE BANKS','Banking'],['FINANCIAL SERVICES','OTHER FINANCIAL INSTITUTIONS','Financial services'],['FINANCIAL SERVICES','MORTGAGE CARRIERS,BROKERS AND SERVICES','Financial services'],['FINANCIAL SERVICES','INSURANCE CARRIERS, BROKERS AND SERVICES','Insurance'],['ICT','TELECOMMUNICATIONS SERVICES','Telecom'],['CONSTRUCTION/REAL ESTATE','REAL ESTATE INVESTMENT TRUSTS (REITS)','Real estate'],['AGRICULTURE','CROP PRODUCTION','Agriculture'],['CONSUMER GOODS','FOOD PRODUCTS','Consumer goods'],['INDUSTRIAL GOODS','BUILDING MATERIALS','Industrial goods'],['HEALTHCARE','PHARMACEUTICALS','Healthcare'],['OIL AND GAS','PETROLEUM AND PETROLEUM PRODUCTS','Oil & gas']];
 for(const [parent,sub,sector]of pairs){assert.equal(officialSectorFor(parent,sub),sector);const[e]=parse([`${parent}\n${header(sub)}`]);assert.equal(e.sector,sector);assert.equal(e.parent,parent);assert.equal(e.subsection,sub);}
 for(const [p,s]of [['NATURAL RESOURCES','CHEMICALS'],['INDUSTRIAL GOODS','CHEMICALS'],['ICT','COMPUTERS AND PERIPHERALS'],['SERVICES','ROAD TRANSPORTATION'],['CONSTRUCTION/REAL ESTATE','INFRASTRUCTURE/HEAVY CONSTRUCTION'],['banking','BANKING'],['FINANCIAL SERVICES','UNKNOWN']])assert.equal(officialSectorFor(p,s),null);
});
test('page board unknown parent and unknown subsection reset context without metadata inheritance',()=>{
 for(const boundary of ['Page 1 of 2','PRICES FOR GROWTH BOARD SECURITIES','UNKNOWN SOURCE SECTION','UNKNOWN SECTION 2','Unknown mixed-case section','<script>untrusted</script>']){
  const rows=parse([`FINANCIAL SERVICES\n${header('BANKING')}`,`${boundary}\n${header('BANKING')}`]);assert.equal(rows[0].sector,'Banking');assert.equal(rows[1].sector,null);
 }
 const rows=parse([`FINANCIAL SERVICES\n${header('BANKING')}`,header('UNKNOWN')]);assert.equal(rows[1].sector,null);
 const noParent=parse([header('BANKING')]);assert.equal(noParent[0].sector,null);assert.notEqual(noParent[0].sector,'Old wrong metadata');
});
test('full dated source and exact universe validation precedes classification',()=>{
 const f=fixture([`FINANCIAL SERVICES\n${header('BANKING')}`]);
 assert.throws(()=>parseOfficialSectorEvidence(f.text.replace('EQUITIES TOTALS 1 10','EQUITIES TOTALS 2 10'),date,f.names,f.symbols),/totals/);
 assert.throws(()=>parseOfficialSectorEvidence(f.text,'2026-11-26',f.names,f.symbols),/date/);
 assert.throws(()=>parseOfficialSectorEvidence(f.text,date,new Map(),f.symbols),/Unmapped/);
 assert.throws(()=>parseOfficialSectorEvidence(f.text,date,f.names,new Set(['OTHER'])),/Incomplete/);
});

test('sector evidence resolves the actual 30-character DANGREF name through unique verified canonical identity',()=>{
 const prefix='DANGOTE PETROLEUM REFINERY AND',full='DANGOTE PETROLEUM REFINERY AND PETROCHEMICALS FZE';
 const f=fixture([`OIL AND GAS\n${header('PETROLEUM AND PETROLEUM PRODUCTS')}`]);
 f.text=f.text.replace('SYNTHETIC COMPANY A PLC',prefix);f.names=new Map([[full,[{symbol:'DANGREF',sector:null}]]]);f.symbols=new Set(['DANGREF']);
 const [row]=parseOfficialSectorEvidence(f.text,date,f.names,f.symbols);
 assert.deepEqual(row,{symbol:'DANGREF',name:full,parent:'OIL AND GAS',subsection:'PETROLEUM AND PETROLEUM PRODUCTS',sector:'Oil & gas'});
 const ambiguous=new Map([...f.names,[prefix+' OTHER COMPANY',[{symbol:'OTHER',sector:null}]]]);
 assert.throws(()=>parseOfficialSectorEvidence(f.text,date,ambiguous,new Set(['DANGREF','OTHER'])),/Ambiguous/);
 assert.throws(()=>parseOfficialSectorEvidence(f.text.replace(prefix,prefix.slice(0,29)),date,f.names,f.symbols),/Unmapped/);
 assert.throws(()=>parseOfficialSectorEvidence(f.text.replace('EQUITIES TOTALS 1 10','EQUITIES TOTALS 2 10'),date,f.names,f.symbols),/totals/);
});

test('subtotals close row admission but retain parent for a new exact subsection header',()=>{
 const rows=parse([`FINANCIAL SERVICES\n${header('BANKING')}`,`BANKING 1 10\n${header('OTHER FINANCIAL INSTITUTIONS')}`]);assert.equal(rows[1].sector,'Financial services');
 const missingHeader=parse([`FINANCIAL SERVICES\n${header('BANKING')}`,'BANKING 1 10']);assert.equal(missingHeader[1].sector,null);
});
