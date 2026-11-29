import { UnknownNgxInstrumentError, parseOfficialSummary } from './official-parser.mjs';
/** Resolve against an already verified, <=7-day universe; refresh at most once
 * only for a genuinely unrecognized price-list entry. */
export async function resolveOfficialRecords({text,date,asOf,cachedUniverse,fetchUniverse}) {
  let universe=cachedUniverse;
  if (!universe) universe=await fetchUniverse();
  try {
    return parseOfficialSummary(text,asOf,universe.names,universe.symbols,date);
  } catch (error) {
    if (!(error instanceof UnknownNgxInstrumentError) || !cachedUniverse) throw error;
    universe=await fetchUniverse();
    return parseOfficialSummary(text,asOf,universe.names,universe.symbols,date);
  }
}
