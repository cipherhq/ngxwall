import type{PrimaryProgress}from'./progress';
export type{PrimaryProgress}from'./progress';
export type PrimaryCoordinatorState={running:boolean;inFlight:boolean;progress:PrimaryProgress|null;message:string};
export function validatePrimaryProgress(value:unknown):PrimaryProgress;
export function submitPrimaryStep(fetcher?:typeof fetch):Promise<PrimaryProgress>;
export function createPrimaryCoordinator(options:{submit:()=>Promise<PrimaryProgress>;onUpdate:(state:PrimaryCoordinatorState)=>void;isVisible:()=>boolean;isCurrentPage:()=>boolean;now?:()=>number;elapsedNow?:()=>number;schedule?:(callback:()=>void,delay:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void}):{start:(progress:PrimaryProgress)=>boolean;stop:(message?:string)=>void;visibilityChanged:()=>void;dispose:()=>void};
