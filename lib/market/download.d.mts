export type NgxDocument = {body:Uint8Array;etag:string|null;lastModified:string|null};
export type NgxDocumentCache = {get(url:string):Promise<NgxDocument|null>;put(url:string,entry:NgxDocument):Promise<void>;admit(url:string):Promise<boolean>};
export function downloadNgxPdf(url:string,fetcher?:typeof fetch,delay?:(ms:number)=>Promise<void>,cache?:NgxDocumentCache):Promise<Uint8Array>;
