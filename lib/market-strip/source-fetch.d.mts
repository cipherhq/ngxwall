export type SourceId='nfem'|'ntb'|'nbs'|'eia';
export type SourceDocument={url:string;body:Uint8Array;sha:string;etag:string|null;lastModified:string|null;notPublished:boolean};
export type CacheEntry={body_base64:string;body_sha256:string;etag:string|null;last_modified:string|null};
export const USER_AGENT:string;
export const SOURCES:Record<SourceId,{publisher:string;url:string;robots:string;maxBytes:number}>;
export class SourceError extends Error {category:string;backoff:number;constructor(category:string,backoff?:number)}
export function validSourceUrl(source:string,url:string):boolean;
export function hash(body:Uint8Array):string;
export function retrySeconds(raw:string|null,now?:number):number;
export function robotsAllows(text:string,url:string,options?:{maxCrawlDelay?:number}):boolean;
export function fetchSource(source:SourceId,url:string,options:{cache?:CacheEntry|null;admit:(url:string)=>Promise<boolean>;fetcher?:typeof fetch;deadlineAt?:number;robots?:boolean}):Promise<SourceDocument>;
