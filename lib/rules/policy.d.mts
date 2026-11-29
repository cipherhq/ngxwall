export type StrategyRules={coreAllocation:number;satelliteAllocation:number;cashAllocation:number;maxCorePosition:number;maxSatellitePosition:number;maxSector:number;riskPerTrade:number;maxDailyValue:number;stopPct:number;target1Pct:number;target2Pct:number;trailingPct:number;timeStopWeeks:number;halfRiskDrawdown:number;haltDrawdown:number;maxApprovalProposals:number;maxAutoTrades:number;pauseNewTrades:boolean};
export const DEFAULT_RULES:Readonly<StrategyRules>;
export const RULE_FIELDS:ReadonlyArray<keyof StrategyRules>;
export function validateRules(value:unknown):StrategyRules;
export function parseRulesForm(form:FormData):StrategyRules;
export function safeSourceUrl(value:unknown):string;
export function parseFundamental(form:FormData,today:string):{symbol:string;pe:number;dividendYield:number;asOf:string;sourceUrl:string};
