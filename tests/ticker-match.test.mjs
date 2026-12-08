import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchArticleTickers,reconcileArticleTickers} from '../lib/llm/ticker-match.mjs';
const instruments=[{symbol:'ZENITHBANK',name:'Zenith Bank Plc'},{symbol:'GTCO',name:'Guaranty Trust Holding Company Plc'},{symbol:'TOTAL',name:'TotalEnergies Marketing Nigeria Plc'}];
test('finds explicit name alias and ticker without matching substrings',()=>{
 assert.deepEqual(matchArticleTickers({headline:'Zenith Bank and GTCO publish results'},instruments),['GTCO','ZENITHBANK']);
 assert.deepEqual(matchArticleTickers({headline:'Total spending rises across Nigeria'},instruments),[]);
 assert.deepEqual(matchArticleTickers({headline:'Results',excerpt:'TotalEnergies Marketing Nigeria announced a dividend'},instruments),['TOTAL']);
});

test('drops unsupported model links and preserves grounded sentiment',()=>{
 assert.deepEqual(reconcileArticleTickers({headline:'Zenith Bank results'},instruments,[{symbol:'TOTAL',direction:'up'},{symbol:'ZENITHBANK',direction:'down'}]),[{symbol:'ZENITHBANK',direction:'down'}]);
});
test('reviewed one-word brand matches, longer issuer wins, and generic ticker needs context',()=>{
 const issuers=[{symbol:'TRANSCORP',name:'Transnational Corporation Plc'},{symbol:'TRANSPOWER',name:'Transcorp Power Plc'},{symbol:'TOTAL',name:'TotalEnergies Marketing Nigeria Plc'}];
 assert.deepEqual(matchArticleTickers({headline:'Transcorp earnings rise'},issuers),['TRANSCORP']);
 assert.deepEqual(matchArticleTickers({headline:'Transcorp Power earnings rise'},issuers),['TRANSPOWER']);
 assert.deepEqual(matchArticleTickers({headline:'TRANSCORP POWER earnings rise'},issuers),['TRANSPOWER']);
 assert.deepEqual(matchArticleTickers({headline:'$TRANSCORP and TRANSCORP POWER earnings rise'},issuers),['TRANSCORP','TRANSPOWER']);
 assert.deepEqual(matchArticleTickers({headline:'TOTAL spending rises'},issuers),[]);
 assert.deepEqual(matchArticleTickers({headline:'NGX:TOTAL earnings rise'},issuers),['TOTAL']);
});

test('duplicate issuer names are omitted without losing unique symbols and foreign names are not mapped to Nigeria',()=>{
 const duplicates=[{symbol:'UHOMREIT',name:'UH Real Estate Investment Trust'},{symbol:'UHREIT',name:'UH Real Estate Investment Trust'},{symbol:'FIDELITYBK',name:'Fidelity Bank PLC'}];
 assert.deepEqual(matchArticleTickers({headline:'UH Real Estate Investment Trust reported earnings'},duplicates),[]);
 assert.deepEqual(matchArticleTickers({headline:'UHOMREIT reported earnings'},duplicates),['UHOMREIT']);
 assert.deepEqual(matchArticleTickers({headline:'Fidelity Bank Ghana opens an IPO'},duplicates),[]);
 assert.deepEqual(matchArticleTickers({headline:'$FIDELITYBK and Fidelity Bank Ghana'},duplicates),['FIDELITYBK']);
});

test('a reviewed alias colliding with another issuer name is never assigned by that name',()=>{
 const two=[{symbol:'GTCO',name:'Guaranty Trust Holdings Plc'},{symbol:'OTHER',name:'Guaranty Trust Holding Company'}];
 assert.deepEqual(matchArticleTickers({headline:'Guaranty Trust Holding Company announced results'},two),[]);
 assert.deepEqual(matchArticleTickers({headline:'GTCO announced results'},two),['GTCO']);
});

test('matches reviewed Oando and Cornerstone insurer context without generic cornerstone false positives',()=>{
 const issuers=[{symbol:'OANDO',name:'OANDO PLC'},{symbol:'CORNERST',name:'CORNERSTONE PLC'},{symbol:'AIICO',name:'AIICO INSURANCE PLC'}];
 assert.deepEqual(matchArticleTickers({headline:'Oando sets terms for rights issue'},issuers),['OANDO']);
 assert.deepEqual(matchArticleTickers({headline:'AIICO-Cornerstone merger raises stakes for insurers'},issuers),['AIICO','CORNERST']);
 assert.deepEqual(matchArticleTickers({headline:'Trust is the cornerstone of economic reform'},issuers),[]);
});

test('distinguishes the listed Dangote refinery from its cement and sugar issuers',()=>{
 const issuers=[
  {symbol:'DANGREF',name:'DANGOTE PETROLEUM REFINERY AND PETROCHEMICALS FZE'},
  {symbol:'DANGCEM',name:'DANGOTE CEMENT PLC'},
  {symbol:'DANGSUGAR',name:'DANGOTE SUGAR REFINERY PLC'},
 ];
 assert.deepEqual(matchArticleTickers({headline:'Dangote Refinery posts earnings'},issuers),['DANGREF']);
 assert.deepEqual(matchArticleTickers({headline:'Dangote Petroleum Refinery announces dividend'},issuers),['DANGREF']);
 assert.deepEqual(matchArticleTickers({headline:'Dangote Sugar refinery announces dividend'},issuers),['DANGSUGAR']);
 assert.deepEqual(matchArticleTickers({headline:'Dangote Cement reports results'},issuers),['DANGCEM']);
 assert.deepEqual(matchArticleTickers({headline:'Aliko Dangote speaks on the economy'},issuers),[]);
});

test('subsidiary headlines link neutrally and preserve explicit issuer directions',()=>{
 const companies=[{symbol:'FIRSTHOLDCO',name:'First HoldCo Plc'},{symbol:'STERLINGNG',name:'Sterling Financial Holdings Company Plc'},{symbol:'HONYFLOUR',name:'Honeywell Flour Mill Plc'}];
 assert.deepEqual(reconcileArticleTickers({headline:'Sterling Bank announces expansion',excerpt:'Sterling Bank Canada issued a statement'},companies,[]),[]);
 const tag=(headline)=>reconcileArticleTickers({headline},companies,[{symbol:'FIRSTHOLDCO',direction:'up'}]);
 assert.deepEqual(tag('FirstBank supports sight-restoring surgeries'),[{symbol:'FIRSTHOLDCO',direction:'neutral'}]);
 assert.deepEqual(tag('Sterling Bank recognised for financing sanitation'),[{symbol:'STERLINGNG',direction:'neutral'}]);
 assert.deepEqual(tag('FirstBank Ghana and Sterling Bank Canada'),[]);
 assert.deepEqual(tag('Honeywell Flour Mills leads gainers'),[{symbol:'HONYFLOUR',direction:'neutral'}]);
 assert.deepEqual(tag('First HoldCo posts results for FirstBank'),[{symbol:'FIRSTHOLDCO',direction:'up'}]);
});

test('currency context and NGX market shorthand link only neutral domestic evidence',()=>{
 const universe=[{symbol:'FIRSTHOLDCO',name:'First HoldCo Plc'},{symbol:'MTNN',name:'MTN Nigeria Communications Plc'}];
 const tag=(headline,excerpt='')=>reconcileArticleTickers({headline,excerpt},universe,[]);
 assert.deepEqual(tag('FirstBank and PAPSS','converting naira into US dollars'),[{symbol:'FIRSTHOLDCO',direction:'neutral'}]);
 assert.deepEqual(tag('FirstBank US expands dollar access'),[]);
 assert.deepEqual(tag('FirstBank Ghana buys US dollars'),[]);
 assert.deepEqual(tag('NGX sell-off as MTN and energy stocks lead losses'),[{symbol:'MTNN',direction:'neutral'}]);
 for(const h of ['MTN expands network','NGX stocks fall as MTN Ghana reports','MTN Group shares and NGX index','NGX welcomes MTN executives'])assert.deepEqual(tag(h),[]);
});

test('reviewed brand spellings bind to listed issuers without adding a direction',()=>{
 const listed=[['MANSARD','AXAMANSARD INSURANCE PLC','AXA Mansard projects profit'],['MAYBAKER','MAY & BAKER NIGERIA PLC','May and Baker Nigeria results'],['ETRANZACT','E-TRANZACT INTERNATIONAL PLC','eTranzact International results'],['JAPAULGOLD','JAPAUL GOLD & VENTURES PLC','Japaul Gold and Ventures reports'],['SUNUASSUR','SUNU ASSURANCES NIGERIA PLC','SUNU Assurance Nigeria reports']];
 const stocks=listed.map(([symbol,name])=>({symbol,name}));
 for(const [symbol,,headline] of listed){
  assert.deepEqual(reconcileArticleTickers({headline},stocks,[]),[{symbol,direction:'neutral'}]);
  assert.deepEqual(reconcileArticleTickers({headline},instruments,[]),[]);
 }
 for(const headline of ['AXA France','Mansard roofs','SUNU Assurance Ghana','May and Baker UK','Gold and Ventures'])
   assert.deepEqual(reconcileArticleTickers({headline},stocks,[]),[]);
});
