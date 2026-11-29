export function downloadNgxPdf(url:string,fetcher?:typeof fetch,delay?:(ms:number)=>Promise<void>):Promise<Uint8Array>;
