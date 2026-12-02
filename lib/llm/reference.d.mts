export const TAGGING_POLICY_VERSION:string;
export const MAX_PROMPT_BYTES:number;
export const TAG_SECTORS:ReadonlyArray<string>;
export const REVIEWED_ALIASES:Readonly<Record<string,ReadonlyArray<string>>>;
export const MACRO_SECTOR_GUIDANCE:ReadonlyArray<string>;
export type CompanyReference={symbol:string;name:string;aliases:string[]};
export function companyReference(instruments:Array<{symbol:string;name:string}>,aliasRows?:Array<{symbol:string;alias:string}>,options?:{allowAmbiguousNames?:boolean}):CompanyReference[];
