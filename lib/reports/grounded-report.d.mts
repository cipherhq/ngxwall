import type {ReportSnapshot,ReportContent} from './policy.mjs';
export type GroundedBatchDriver='momentum'|'volume'|'liquidity'|'score'|'news';
export type GroundedBatchAction='buyNow'|'trim'|'sellWatch'|'hold';
export type GroundedBatchSelection={headlineSourceId:string;selections:Array<{symbol:string;action:GroundedBatchAction;drivers:GroundedBatchDriver[];scenarioFocus:'balanced'|'upside'|'downside';sourceId:string|null}>};
/** Snapshot facts, eligibility, positions and source bindings require independent verification. */
export function makeGroundedReportPrompt(snapshot:ReportSnapshot):{system:string;user:string;outputSchema:Record<string,unknown>};
export function validateGroundedReportSelection(value:unknown,snapshot:ReportSnapshot):GroundedBatchSelection;
export function renderGroundedReport(snapshot:ReportSnapshot,value:unknown):ReportContent;
