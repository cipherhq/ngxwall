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
