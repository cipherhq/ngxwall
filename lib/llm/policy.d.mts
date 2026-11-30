export type Price={input:number;output:number;cached:number;maxInput:number;longThreshold?:number;longInput?:number;longOutput?:number;longCached?:number};
export type Tag={article_id:string;summary:string;tickers:Array<{symbol:string;direction:'up'|'down'|'neutral'}>;sectors:string[];event_type:string;sentiment:number;impact:number;horizon:number;confidence:number;why:string};
export const PRICING_VERSION:string;
export {TAG_SECTORS,TAGGING_POLICY_VERSION,MAX_PROMPT_BYTES} from './reference.mjs';
export const MAX_INPUT_TOKENS:number,MAX_OUTPUT_TOKENS:number,MAX_REPORT_OUTPUT_TOKENS:number;
export function pricing(provider:unknown,model:unknown,now?:Date):Price|null;
export function costMicro(price:Price,input:number,output:number,cached?:number,maxOutput?:number):number;
export function config(env:NodeJS.ProcessEnv,now?:Date):{provider:'openai'|'anthropic';model:string;key:string;price:Price}|null;
export function validateTag(value:unknown,articleId:string,symbols:Set<string>,sectors:Set<string>):Tag;
export type PromptArticle={id:string;headline:string;excerpt:string|null;source_name:string;source_type:string;published_at:string;context_id?:string|null};
export function makePrompt(article:PromptArticle,instruments:Array<{symbol:string;name:string}>,referenceMetadata?:{as_of:string;body_sha256:string;fingerprint:string}):{system:string;user:string};

export const reportConfig:typeof config;
