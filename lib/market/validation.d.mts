export type MarketRecord = {symbol:string;name:string;sector:string|null;market:string;currency:string;tradeDate:string;close:number;open:number|null;high:number|null;low:number|null;volume:number|null;changePct:number|null;marketCap:number|null};
export function parseMarketCsv(input: string): MarketRecord[];
export function isStale(tradeDate:string,today:string,calendar:Array<{calendar_date:string;is_trading_day:boolean}>,asOf:Date):boolean;
export function watDate(now?:Date):string;
export function averagePriorVolume20(tradeDate:string,calendar:Array<{calendar_date:string;is_trading_day:boolean}>,rows:Array<{trade_date:string;volume:unknown}>):number|null;
export function momentumPrior20(tradeDate:string,current:number,calendar:Array<{calendar_date:string;is_trading_day:boolean}>,rows:Array<{trade_date:string;close:unknown}>):number|null;
export function parseRows(input:string): string[][];

export function isEodDateReady(date:string,now?:Date):boolean;
