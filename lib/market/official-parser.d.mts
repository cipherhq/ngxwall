import type {MarketRecord} from './validation.mjs';
export function officialSummaryUrl(date:string):string;
export function officialSharesUrl(date:string):string;
export function parseOfficialSummary(text:string,date:string,instrumentMap:Map<string,Array<{symbol:string;sector:string|null}>>,verifiedUniverse:Set<string>):MarketRecord[];
