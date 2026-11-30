export const OFFICIAL_SECTOR_MAPPING_VERSION:string;
export type OfficialSectorEvidence={symbol:string;name:string;parent:string|null;subsection:string|null;sector:string|null};
export function officialSectorFor(parent:string|null,subsection:string|null):string|null;
export function parseOfficialSectorEvidence(text:string,date:string,instrumentMap:Map<string,Array<{symbol:string;sector:string|null}>>,verifiedUniverse:Set<string>):OfficialSectorEvidence[];
