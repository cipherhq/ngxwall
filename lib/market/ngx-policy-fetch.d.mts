export const NGX_ROBOTS_URL:string;
export class NgxPolicyError extends Error{category:string;backoff:number;constructor(category:string,backoff?:number)}
export class NgxPolicyDeferred extends Error{}
export type NgxPolicyCache={body_base64:string;body_sha256:string;not_published:boolean;etag?:string|null;last_modified?:string|null};
export type NgxPolicyDocument={body:Uint8Array;sha:string;etag:string|null;lastModified:string|null;notPublished:boolean};
export function policyHash(body:Uint8Array):string;
export function policyText(body:Uint8Array,notPublished:boolean):string;
export function verifiedPolicyCache(entry:NgxPolicyCache):NgxPolicyDocument&{text:string};
export function ngxPolicyAllows(entry:NgxPolicyCache,url:string):boolean;
export function fetchNgxPolicy(options:{cached?:NgxPolicyCache|null;admit:()=>Promise<boolean>;fetcher?:typeof fetch}):Promise<NgxPolicyDocument>;
