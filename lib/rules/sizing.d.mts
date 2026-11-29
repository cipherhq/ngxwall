import type{StrategyRules}from './policy.mjs';
export type SizeResult={shares:string;entry:string;personalStop:string;notional:string;actualRisk:string;riskBudget:string;caps:Record<string,string>;blocked:boolean;feesIncluded:boolean};
export function calculateSize(input:Record<string,unknown>,rules:StrategyRules,signal:{eligible:boolean;stale:boolean;market:string;currency:string;sector:string|null;positiveVolume:boolean;entry:string;avgDailyValue:string}|null):SizeResult;
