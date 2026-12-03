import type {MarketRecord} from './validation.mjs';
export class UnknownNgxInstrumentError extends Error {}
export function officialSummaryUrl(date:string):string;
export function officialSharesUrl(date:string):string;
export function summaryReportDate(text:string,printedDate:string):string;
export function parseOfficialSummary(text:string,date:string,instrumentMap:Map<string,Array<{symbol:string;sector:string|null}>>,verifiedUniverse:Set<string>,printedDate?:string):MarketRecord[];
export function parseOfficialSummaryDetailed(text:string,date:string,instrumentMap:Map<string,Array<{symbol:string;sector:string|null}>>,verifiedUniverse:Set<string>,printedDate?:string,allowSameDayTruncation?:boolean):{records:MarketRecord[];mutualFundsSkipped:number};
