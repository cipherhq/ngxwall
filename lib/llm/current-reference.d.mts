export type CurrentTagReference={as_of:string;source_url:string;body_sha256:string;fingerprint:string;row_count:number;instruments:Array<{symbol:string;name:string}>};
export function freezeCurrentReference(value:unknown):CurrentTagReference;
