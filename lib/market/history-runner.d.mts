export type HistoryTarget={trade_date:string;step:'summary'|'shares'|'import';lease_token:string;summary_sha256:string|null;shares_date:string|null};
export type HistoryStepResult={status:string;tradeDate?:string;count?:number;reason?:string};
export function runHistoryStep(operations:{claim:()=>Promise<HistoryTarget|null>;summary:(target:HistoryTarget)=>Promise<void>;shares:(target:HistoryTarget)=>Promise<void>;import:(target:HistoryTarget)=>Promise<number>;fail:(target:HistoryTarget,reason:string)=>Promise<void>}):Promise<HistoryStepResult>;
