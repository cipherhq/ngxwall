// Public synthetic documents/numbers only. No production financial source bytes.
import{createHash}from'node:crypto';
import{syntheticPdf}from'../../scripts/pdf-fixtures.mjs';
import{primaryDigest}from'../../lib/fundamentals/packet.mjs';
export const fixtureNow=new Date('2026-12-01T02:00:00.000Z');
export const fixtureBody=id=>Buffer.concat([Buffer.from(syntheticPdf().toString().replaceAll('27/11/2026','30/11/2026')),Buffer.from('\n% Synthetic primary fixture '+id+'\n')]);
export const fixtureSha=id=>createHash('sha256').update(fixtureBody(id)).digest('hex');
export const citation=(target='C-G1')=>({target,sha256:fixtureSha(target),page:1,table:'Synthetic ordinary attribution table',column:'Synthetic Group ordinary',publishedAt:'2026-10-30T12:00:00.000Z'});
export function packetFixture(){
 const profit=(start,end,raw,target)=>({start,end,amount:{raw,unit:'NGN_thousands',ngn:String(BigInt(raw)*1000n)},citations:[citation(target)]});
 return{version:'primary-fundamentals-packet-v1',market:'NGX',currency:'NGN',symbol:'GTCO',entity:'Synthetic ordinary holding group',method:'primary_marketcap_ttm_ordinary_v1',informationCutoff:'2026-11-30T18:00:00.000Z',reviewedAt:'2026-11-30T17:00:00.000Z',supersedes:null,
 quote:{date:'2026-11-30',close:'25',sessionHash:fixtureSha('quote'),rowSetHash:'e'.repeat(64),rowHash:'f'.repeat(64),sourceUrl:'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2030-11-2026.pdf',cap:{amount:{raw:'1000000',unit:'NGN_millions',ngn:'1000000000000'},granularity:'0.01',page:1,table:'Synthetic Price List',column:'MARKET CAP(Nm)',approximate:true}},
 earnings:{entity:'Synthetic ordinary holding group',scope:'group_ordinary_attributable',accounting:'IFRS',restatement:'synthetic-compatible-current-restatement',compatible:true,current:profit('2026-01-01','2026-09-30','20000000','C-G1'),priorFY:profit('2025-01-01','2025-12-31','30000000','C-G2'),comparative:profit('2025-01-01','2025-09-30','25000000','C-G1')},
 capital:{from:'2026-11-30',through:'2026-11-30',entity:'Synthetic ordinary holding group',scope:'whole_parent_ordinary',singleOrdinaryClass:true,pariPassu:true,preferenceExcluded:true,floatSubsetExcluded:true,treasuryResolved:true,fungibilityResolved:true,issuedShares:null,sharesDate:null,continuityProven:false,citations:[citation('C-G3')]},
 dividends:{complete:false,reason:'incomplete_inventory',windowStart:'2025-11-30',windowEnd:'2026-11-30',noEligibleProof:false,inventory:[],events:[]}};
}
export function completeFixture(){const p=packetFixture();p.dividends={...p.dividends,complete:true,reason:'complete',inventory:[citation('C-G3')],events:[{id:'synthetic-final-ordinary-2026',kind:'ordinary_cash',status:'approved_paid',exDate:'2026-05-01',approvedAt:'2026-04-25T12:00:00.000Z',paidAt:'2026-05-10T12:00:00.000Z',publishedAt:'2026-04-20T12:00:00.000Z',amount:{raw:'250',unit:'kobo',ngn:'2.5'},normalization:{numerator:'1',denominator:'1',citations:[citation('C-G3')]},capitalDigest:primaryDigest(p.capital),citations:[citation('C-G3')]}]};return p;}
