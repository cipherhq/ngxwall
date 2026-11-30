export const RECOVERY_VERSION:string;
export const RECOVERY_DOCUMENTS:ReadonlyArray<Readonly<{date:string;kind:string;url:string;maximumAttempts:number}>>;
export function recoveryDocumentUrl(date:string,kind:string):string;
export function validateRecoverySummary(body:Uint8Array,text:string,pageCount:number,date:string):string;
export const recoveryPdfFetch:typeof fetch;
