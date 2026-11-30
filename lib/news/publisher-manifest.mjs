/** Frozen primary governance research, not article originality or raw-body evidence.
 * Canonical UTF-8 JSON uses the insertion order below, no whitespace/newline.
 * SQL stores the same bytes and hashes them with PostgreSQL sha256(bytea).
 * This module performs no retrieval, persistence or metadata promotion.
 */
export const PUBLISHER_MANIFEST_VERSION='data-readiness-publishers-v1';
export const PUBLISHER_SPEC_VERSION='data-readiness-A-v1';
export const PUBLISHER_REVIEWER=Object.freeze({role:'R2 Requirements Validator',identity:'/root/r2_data_spec'});
export const PUBLISHER_RESEARCH_DATE='2026-11-30';
export const PUBLISHER_MANIFEST=Object.freeze([
 Object.freeze({sourceId:'punch',publisherGroup:'punch',evidence:Object.freeze([
  Object.freeze({url:'https://punchng.com/about-us/',normalizedFact:'PUNCH (Nigeria) Limited identifies its publishing company and Aboderin founding leadership and separate board/management'}),
 ])}),
 Object.freeze({sourceId:'nairametrics',publisherGroup:'nairametrics',evidence:Object.freeze([
  Object.freeze({url:'https://nairametrics.com/about-nairametrics/',normalizedFact:'Nairametrics identifies founder/CEO Ugochukwu Obi-Chukwu'}),
  Object.freeze({url:'https://nairametrics.com/2019/03/06/about-nairametrics-com-and-its-management-and-editorial-team/',normalizedFact:'Nairametrics Financial Advocates Limited is identified as owner.'}),
 ])}),
]);
export function canonicalPublisherFacts(entry){
 return JSON.stringify({version:PUBLISHER_MANIFEST_VERSION,sourceId:entry.sourceId,publisherGroup:entry.publisherGroup,evidence:entry.evidence.map(e=>({url:e.url,normalizedFact:e.normalizedFact}))});
}
