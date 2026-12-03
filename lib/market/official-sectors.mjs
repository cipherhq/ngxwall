import {parseOfficialSummaryDetailed} from './official-parser.mjs';
export const OFFICIAL_SECTOR_MAPPING_VERSION='ngx-official-sections-v1';
/** Exact reviewed source pairs only. Unknown sections never inherit metadata. */
const sections={
 'FINANCIAL SERVICES':{'BANKING':'Banking','MICRO-FINANCE BANKS':'Banking','OTHER FINANCIAL INSTITUTIONS':'Financial services','MORTGAGE CARRIERS, BROKERS AND SERVICES':'Financial services','MORTGAGE CARRIERS,BROKERS AND SERVICES':'Financial services','INSURANCE CARRIERS, BROKERS AND SERVICES':'Insurance'},
 'ICT':{'TELECOMMUNICATIONS SERVICES':'Telecom'},
 'CONSTRUCTION/REAL ESTATE':{'REAL ESTATE DEVELOPMENT':'Real estate','REAL ESTATE INVESTMENT TRUSTS (REITS)':'Real estate'},
 'AGRICULTURE':Object.fromEntries(['CROP PRODUCTION','LIVESTOCK/ANIMAL SPECIALTIES'].map(s=>[s,'Agriculture'])),
 'CONSUMER GOODS':Object.fromEntries(['BEVERAGES--BREWERS/DISTILLERS','FOOD PRODUCTS','FOOD PRODUCTS--DIVERSIFIED','HOUSEHOLD DURABLES','PERSONAL/HOUSEHOLD PRODUCTS'].map(s=>[s,'Consumer goods'])),
 'INDUSTRIAL GOODS':Object.fromEntries(['BUILDING MATERIALS','ELECTRONIC AND ELECTRICAL PRODUCTS','PACKAGING/CONTAINERS'].map(s=>[s,'Industrial goods'])),
 'HEALTHCARE':Object.fromEntries(['HEALTHCARE PROVIDERS','MEDICAL SUPPLIES','PHARMACEUTICALS'].map(s=>[s,'Healthcare'])),
 'OIL AND GAS':Object.fromEntries(['EXPLORATION AND PRODUCTION','ENERGY EQUIPMENT AND SERVICES','INTEGRATED OIL AND GAS SERVICES','PETROLEUM AND PETROLEUM PRODUCTS'].map(s=>[s,'Oil & gas'])),
};
export function officialSectorFor(parent,subsection){return Object.hasOwn(sections,parent)&&Object.hasOwn(sections[parent],subsection)?sections[parent][subsection]:null;}
/** Reparse the full strict dated, verified-session universe before interpreting any section. */
export function parseOfficialSectorEvidence(text,date,instrumentMap,verifiedUniverse){
 // The caller supplies canonical identities from this exact verified session.
 // The full reparse still rejects ambiguous prefixes and invalid totals.
 const {records}=parseOfficialSummaryDetailed(text,date,instrumentMap,verifiedUniverse,date,true);
 const byName=new Map(records.map(r=>[r.name,r])),evidence=new Map();
 let parent=null,subsection=null,table=false;
 for(const raw of text.split(/\r?\n/)){
  const line=raw.trim().replace(/\s+/g,' ');
  if(/^PRICES FOR MUTUAL FUND SECURITIES$/i.test(line)||/^EQUITIES TOTALS\s/.test(line))break;
  if(/^Page \d+ of \d+$/.test(line)||/^PRICES FOR /.test(line)||/^Prices for Securities Traded as of /.test(line)||/^Printed /.test(line)) {parent=null;subsection=null;table=false;continue;}
  const header=line.match(/^S\/N (.*?) MARKET CAP\(N[mM]\) PRICE %CHANGE TRADES VOLUME$/);
  if(header){subsection=header[1];table=true;continue;}
  const row=line.match(/^\d+\s+(.+?)\s+[\d,]+\.\d{2}\s+[\d,]+\.\d{2}\s+(?:-|[-+]?\d+(?:\.\d+)?)\s+[\d,]+\s+[\d,]+$/);
  if(row){
   let item=byName.get(row[1]);
   if(!item&&row[1].length===30){
    const matches=records.filter(record=>record.name.startsWith(row[1]+' '));
    if(matches.length>1)throw Error('Ambiguous NGX instrument');
    item=matches[0];
   }
   if(!item)continue;
   if(evidence.has(item.symbol))throw Error('Duplicate sector evidence');
   evidence.set(item.symbol,{symbol:item.symbol,name:item.name,parent:table?parent:null,subsection:table?subsection:null,sector:table?officialSectorFor(parent,subsection):null});continue;
  }
  if(!line||line==='Price List (Equities)'||/^Copyright /.test(line))continue;
  // A source subtotal closes its table but retains the explicit parent so a
  // following new subsection header can reuse it. It cannot admit more rows.
  if(/^[A-Z][A-Z0-9 /&(),.-]* [\d,]+ [\d,]+$/.test(line)){subsection=null;table=false;continue;}
  // Unknown numeric/mixed-case/malformed headings also clear context. Never
  // inherit a known category across an unrecognized line.
  parent=/^[A-Z][A-Z0-9 /&(),.-]*$/.test(line)?line:null;subsection=null;table=false;
 }
 if(evidence.size!==records.length)throw Error('Incomplete sector evidence');
 return records.map(r=>evidence.get(r.symbol));
}
