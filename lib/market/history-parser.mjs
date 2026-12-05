import { officialSharesUrl, parseOfficialSummaryDetailed, summaryReportDate } from './official-parser.mjs';

/** Exact dated official identity evidence; current instrument metadata is never
 * an input. Wider alias intervals require separately reviewed evidence. */
export function historicalUniverse(date,evidence) {
  if (!evidence || evidence.reportDate!==date || evidence.sourceUrl!==officialSharesUrl(date) || !/^[0-9a-f]{64}$/.test(evidence.bodySha256) || !Array.isArray(evidence.identities) || evidence.identities.length<1 || evidence.identities.length>2000) throw new Error('Historical identity evidence unavailable');
  const names=new Map(),symbols=new Set();
  for(const item of evidence.identities) {
    if(!item || typeof item.name!=='string' || !/^[A-Z0-9 .&/(),-]{1,300}$/.test(item.name) || typeof item.symbol!=='string' || !/^[A-Z][A-Z0-9.-]{0,19}$/.test(item.symbol) || names.has(item.name) || symbols.has(item.symbol)) throw new Error('Ambiguous historical identity');
    names.set(item.name,[{symbol:item.symbol,sector:null}]);symbols.add(item.symbol);
  }
  return {names,symbols};
}
export function parseHistoricalSummary(text,date,evidence) {
  if(summaryReportDate(text,date)!==date) throw new Error('Historical report date mismatch');
  const universe=historicalUniverse(date,evidence);
  // historicalUniverse has already required the exact same-date shares file.
  return parseOfficialSummaryDetailed(text,date,universe.names,universe.symbols,date,true);
}
