export type BenchmarkObservation={id:string;series:string;date:string;value:string;publisher:string;sourceUrl:string;convention:string;correctionOf:string|null;createdAt:string};
export type RaceRow={id:string;label:string;ngnReturn:string|null;usdReturn:string|null;ngnReference:string|null;usdReference:string|null;observedDrawdown:string|null;points:number;gaps:number;reasons:string[]};
export type InceptionRow={label:string;openedAt:string;asOf:string;equity:string|null;openingEquity:string;returnPct:string|null};
export type RaceState={scope:'shared'|'mine';unavailable:boolean;reasons:string[];asOf:string|null;interval:{start:string;end:string}|null;rows:RaceRow[];sinceInception:InceptionRow[];definition:string};
export type RaceSources={asOf:string;accounts:Array<{id:string;scope:'shared'|'mine';openedAt:string;openingMinor:string;snapshot:{equityMinor:string|null};points:Array<{id:string;date:string;equityMinor:string;observedAt:string}>}>;benchmarks:BenchmarkObservation[];calendar:Array<{date:string;trading:boolean}>};
export function projectRace(source:RaceSources,scope:'shared'|'mine'):RaceState;
