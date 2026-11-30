export const NBS_VERIFICATION_URLS:Readonly<{robots:string;catalog:string}>;
export function verificationUrl(role:string,url:string):boolean;
export function fetchVerificationDocument(role:string,url:string,options:{admit:(url:string)=>Promise<boolean>;deadlineAt:number;fetcher?:typeof fetch}):Promise<{url:string;body:Uint8Array;sha:string;status:number;contentType:string|null;etag:string|null;lastModified:string|null;retryAfter:string|null}>;
