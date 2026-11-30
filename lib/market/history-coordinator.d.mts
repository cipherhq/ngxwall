export type HistoryProgress={runId:string;total:60;done:number;missing:number;pending:number;collectionEnabled:boolean;nextDueAt:string|null};
export type HistoryCoordinatorState={running:boolean;inFlight:boolean;progress:HistoryProgress|null;message:string};
export function validateHistoryProgress(value:unknown):HistoryProgress;
export function submitHistoryStep(fetcher?:typeof fetch):Promise<HistoryProgress>;
export function createHistoryCoordinator(options:{submit:()=>Promise<HistoryProgress>;onUpdate:(state:HistoryCoordinatorState)=>void;isVisible:()=>boolean;isCurrentPage:()=>boolean;now?:()=>number;elapsedNow?:()=>number;schedule?:(callback:()=>void,delay:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void}):{start:(progress:HistoryProgress)=>boolean;stop:(message?:string)=>void;visibilityChanged:()=>void;dispose:()=>void};
