import type { MarketRecord } from './validation.mjs';
type Universe = { names:Map<string,Array<{symbol:string;sector:string|null}>>; symbols:Set<string>; reportDate?:string };
export function resolveOfficialRecords(options:{text:string;date:string;asOf:string;cachedUniverse:Universe|null;fetchUniverse:()=>Promise<Universe>}):Promise<MarketRecord[]>;
export function resolveOfficialRecordsDetailed(options:{text:string;date:string;asOf:string;cachedUniverse:Universe|null;fetchUniverse:()=>Promise<Universe>}):Promise<{records:MarketRecord[];mutualFundsSkipped:number}>;
