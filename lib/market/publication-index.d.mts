export const NGX_PUBLICATION_INDEX_URL:string;
export const MAX_INDEX_BYTES:number;
export class PublicationIndexError extends Error {category:string;httpStatus:number|null;code?:string;retryAfterSeconds?:number;constructor(category:string,status?:number|null,backoff?:number);}
export type PublicationCache={body_base64:string;body_sha256:string;etag:string|null;last_modified:string|null};
export function publicationListing(body:Uint8Array,date:string):{published:boolean;rows:number};
export function verifiedPublicationCache(entry:PublicationCache,date:string):{body:Uint8Array;etag:string|null;lastModified:string|null};
export function fetchPublicationIndex(options:{date:string;cached?:PublicationCache|null;admit:()=>Promise<boolean>;fetcher?:typeof fetch}):Promise<{published:boolean;rows:number;body:Uint8Array;etag:string|null;lastModified:string|null;revalidated:boolean;httpStatus:200|304}>;
