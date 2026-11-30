export type StripObservation={series:string;value:string;observed_on:string;reference_month:string|null;released_on:string|null;maturity_on:string|null;next_release_on:string|null;source_url:string;validated_at:string};
export type StripSource={id:string;enabled:boolean;stopped:boolean;error_category:string|null;last_success_at:string|null};
export type StripCell={id:string;source:string;name:string;publisher:string;sourceUrl:string;unit:string;convention:string;digits:number;kind:string;observation:StripObservation|null;value:string;states:string[];reason:string|null;lastChecked:string|null};
export const SERIES:ReadonlyArray<{id:string;source:string;name:string;publisher:string;sourceUrl:string;unit:string;convention:string;digits:number;kind:string}>;
export function dailyFreshness(observedOn:string,calendar:Array<{calendar_date:string;is_trading_day:boolean}>,now:Date):string;
export function buildStrip(observations:StripObservation[],sources:StripSource[],calendar:Array<{calendar_date:string;is_trading_day:boolean}>,now?:Date,unavailable?:boolean):StripCell[];
