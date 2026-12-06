export type HeatmapRow={symbol:string;name:string;tradeDate:string|null;price:number|null;marketCap:number|null;changePct:number|null;sector:string|null;stale:boolean;asOfLabel:string};
export type WallHeatmapState={verified:boolean;backendError:boolean;session:{date:string;sourceUrl:string;sha:string;count:number}|null;current:HeatmapRow[];coverage:HeatmapRow[]};
export type HeatmapGroup={sector:string;rows:HeatmapRow[];cap:number|null;change:number|null;reason:string|null;box?:{left:string;top:string;width:string;height:string}};
export function unavailableHeatmap(backendError?:boolean):WallHeatmapState;
export function decodeHeatmapSnapshot(raw:unknown,asOf:Date):WallHeatmapState;
export function sectorHeatmap(state:WallHeatmapState):{weighted:HeatmapGroup[];unweighted:HeatmapGroup[];excluded:HeatmapRow[];currentCount:number;weightedCount:number;partial:boolean;totalCap:number|null;unavailable:boolean};
