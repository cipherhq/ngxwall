export type NgxFailureCategory='source_http'|'timeout_abort'|'transport'|'admission'|'pdf_invalid_or_size'|'cache'|'persistence'|'unmapped_instrument'|'ambiguous_instrument'|'unknown';
export type NgxFailureDiagnostic={category:NgxFailureCategory;httpStatus:number|null};
export function annotateNgxFailure<T>(error:T,category:NgxFailureCategory,httpStatus?:number|null):T;
export function ngxFailureDiagnostic(error:unknown):NgxFailureDiagnostic;
export function observeNgxFailure<T>(category:NgxFailureCategory,work:()=>Promise<T>):Promise<T>;
export function annotateNgxTransportFailure<T>(error:T,signal:AbortSignal):T;

export function annotateNgxStage<T>(error:T,stage:string):T;
export function ngxFailureStage(error:unknown):string;
