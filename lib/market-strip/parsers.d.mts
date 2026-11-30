export type StripSeries = 'ngx_asi_price' | 'ngx_30_price' | 'cbn_nfem_weighted_ngn_per_usd' | 'cbn_ntb_364_issue_pct' | 'nbs_headline_yoy_base2024' | 'eia_brent_spot_fob_usd_bbl';
export interface StripObservation {
    series: StripSeries;
    value: string;
    observedOn: string;
    sourceUrl: string;
    referenceMonth?: string;
    releasedOn?: string;
    maturityOn?: string;
    nextReleaseOn?: string;
}
export interface NbsRelease {
    sourceUrl: string;
    releasedOn: string;
    referenceMonth: string;
}
export const STRIP_URLS: Readonly<{
    nfem: string;
    ntb: string;
    nbs: string;
    brent: string;
}>;
export function parseCbnNfem(input: string | unknown[], today: string): StripObservation[];
export function parseCbnNtb(input: string | unknown[], today: string): StripObservation[];
export function parseEiaBrent(html: string, today: string): StripObservation[];
export function officialCoverpageUrl(date: string): string;
export function parseNgxCoverpage(text: string, sessionDate: string): StripObservation[];
export function discoverNbsRelease(html: string, today: string): NbsRelease;
export function readBoundedZip(input: Uint8Array, options?: {
    maxEntries?: number;
    maxBytes?: number;
    maxEntryBytes?: number;
}): Map<string, Buffer>;
export function readNbsZipDocuments(input: Uint8Array): {
    pdf: Buffer;
    xlsx: Buffer;
    pdfName: string;
    xlsxName: string;
};
export function parseNbsWorkbook(input: Uint8Array, metadata: NbsRelease, pdfText: string, today: string): StripObservation[];
export function parseNbsReleaseZip(input: Uint8Array, metadata: NbsRelease, pdfText: string, today: string): StripObservation[];
