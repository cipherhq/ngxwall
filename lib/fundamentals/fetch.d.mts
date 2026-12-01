export const PRIMARY_MAX_BYTES:number,PRIMARY_MAX_PAGES:number;
export class PrimaryDeferred extends Error{}
export class PrimaryControlError extends Error{}
export class PrimaryDocumentError extends Error{reason:string;status:number|null;constructor(reason:string,status?:number|null)}
export class PrimaryHttpError extends PrimaryDocumentError{code?:string;retryAfterSeconds?:number;constructor(status:number,retryAfter?:string)}
export type PrimaryDownload={body:Uint8Array;sha256:string;bytes:number;status:number;media:string;startedAt:string;completedAt:string};
export function publicAddress(value:string):boolean;
export function fetchPrimaryPdf(url:string,options:{admit:(signal:AbortSignal)=>Promise<boolean>;deadlineAt?:number}):Promise<PrimaryDownload>;
