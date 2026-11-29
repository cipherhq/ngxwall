export type FeedRecord={headline:string;url:string;publishedAt:string;normalizedHeadline:string;itemKey:string};
export type FeedSource={feed_url:string;feed_hosts:string[];article_hosts:string[];etag:string|null;last_modified:string|null};
export const MAX_FEED_BYTES:number;export const MAX_ITEMS:number;export const USER_AGENT:string;
export function safeArticleUrl(raw:unknown,hosts:string[]):string;
export function normalizedHeadline(value:string):string;
export function parseFeed(xml:string,articleHosts:string[],now?:Date):{records:FeedRecord[];rejected:number;empty:boolean};
export function retryDelay(failures:number,retryAfter?:string|null,now?:number):number|null;
export function downloadFeed(source:FeedSource,options?:{fetchImpl?:typeof fetch;now?:Date;beforeFetch?:()=>Promise<void>}):Promise<{notModified:boolean;records:FeedRecord[];rejected:number;etag:string|null;lastModified:string|null;empty?:boolean}>;
