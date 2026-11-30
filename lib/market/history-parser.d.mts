import type { MarketRecord } from './validation.mjs';
export type HistoricalEvidence={reportDate:string;sourceUrl:string;bodySha256:string;identities:Array<{name:string;symbol:string}>};
export function historicalUniverse(date:string,evidence:HistoricalEvidence):{names:Map<string,Array<{symbol:string;sector:null}>>;symbols:Set<string>};
export function parseHistoricalSummary(text:string,date:string,evidence:HistoricalEvidence):{records:MarketRecord[];mutualFundsSkipped:number};
