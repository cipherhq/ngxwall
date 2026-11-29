export function opportunityFingerprint(signal:object,bucket?:string):string;
export function minorMoney(value:unknown):string;
export function fees(policy:{buy:FeeSide;sell:FeeSide},side:'buy'|'sell',gross:bigint):bigint;
export type FeeSide={components:{name:string;bps:number}[];fixedMinor:number;minimumMinor:number;rounding:'ceil'};
