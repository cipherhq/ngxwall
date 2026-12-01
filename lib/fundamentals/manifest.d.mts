export const PRIMARY_MANIFEST:'data-primary-fundamentals-v3';
export const PRIMARY_OPERATION:'data-primary-fundamentals';
export type PrimaryTarget={id:string;slot:number;symbol:'GTCO'|'ZENITHBANK';purpose:string;url:string};
export const PRIMARY_TARGETS:ReadonlyArray<Readonly<PrimaryTarget>>;
export function primaryTarget(value:unknown):Readonly<PrimaryTarget>|null;
export function primaryPolicyAllows(entry:unknown,url:string):boolean;
