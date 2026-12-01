export const PACKET_VERSION:string,PACKET_VERSION_V2:string,CITATION_VERSION_V2:string,CAP_METHOD:string,SHARES_METHOD:string;
export type PacketEvaluation={packetDigest:string;peActionable:boolean;yieldActionable:boolean;identity:Record<string,unknown>;identityDigest:string;capitalDigest:string;ttmStart:string;ttmEnd:string;earnings:string;pe:string|null;peReason:string|null;dividendYield:string|null;yieldReason:string|null;peNumerator:string;peDenominator:string;yieldNumerator:string;yieldDenominator:string;complete:boolean;peNumber:number|null;yieldNumber:number|null};
export function canonicalJSON(value:unknown):string;
export function primaryDigest(value:unknown):string;
export function decimal(value:string):bigint;
export function decimalString(value:bigint):string;
export function roundRatio(n:bigint,d:bigint):string;
export function boundedNumber(value:unknown,max:number):number|null;
export function precedingYear(date:string):string;
export function evaluatePacket(value:unknown,now?:Date):PacketEvaluation;

export type PublicationPrecision={precision:'unknown';date:null;instant:null}|{precision:'date';date:string;instant:null}|{precision:'instant';date:null;instant:string};
export type PublicationCitation={target:string;sha256:string;page:number;table:string;column:string;publication:PublicationPrecision;firstObservedAt:string};
export function preciseInstant(value:unknown):bigint;
export function validatePublicationCitation(value:unknown,reviewedAt:string,cutoff:string):PublicationCitation;
