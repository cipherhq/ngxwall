export type SharesItem={x:number;y:number;text:string};
export function parseOfficialShares(pages:SharesItem[][],date:string):{names:Map<string,Array<{symbol:string;sector:string|null}>>;symbols:Set<string>};
