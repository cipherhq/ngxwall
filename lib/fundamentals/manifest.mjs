import{verifiedPolicyCache}from'../market/ngx-policy-fetch.mjs';
import{robotsAllows}from'../market-strip/source-fetch.mjs';
export const PRIMARY_MANIFEST='data-primary-fundamentals-v3';
export const PRIMARY_OPERATION='data-primary-fundamentals';
export const PRIMARY_TARGETS=Object.freeze([
  {
    "id": "C-G1",
    "symbol": "GTCO",
    "purpose": "GTCO Q3 2026 full financial statements, replacing the former Q3 CDN URL",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/48178_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"
  },
  {
    "id": "C-G2",
    "symbol": "GTCO",
    "purpose": "GTCO FY2025 full financial statements, replacing the former FY2025 CDN URL",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/46482_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_5_-_FINANCIAL_STATEMENT_FOR_2025_FINANCIAL_STATEMENTS_MARCH_2026.pdf"
  },
  {
    "id": "C-G3",
    "symbol": "GTCO",
    "purpose": "GTCO fifth AGM resolutions",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/46908_GUARANTY_TRUST_HOLDING_COMPANY_PLC-RESOLUTIONS_FROM_THE_FIFTH_ANNUAL_GENERAL_MEETING_CORPORATE_ACTIONS_MAY_2026.pdf"
  },
  {
    "id": "C-G4",
    "symbol": "GTCO",
    "purpose": "GTCO interim-dividend corporate announcement",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/47959_GUARANTY_TRUST_HOLDING_COMPANY_PLC-2026_INTERIM_DIVIDEND_-_CORPORATE_ANNOUNCEMENT__CORPORATE_ACTIONS_SEPTEMBER_2026.pdf"
  },
  {
    "id": "C-Z1",
    "symbol": "ZENITHBANK",
    "purpose": "Zenith Q3 2026 financial statements",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"
  },
  {
    "id": "C-Z2",
    "symbol": "ZENITHBANK",
    "purpose": "Zenith Q2 2026 financial statements",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"
  },
  {
    "id": "C-Z3",
    "symbol": "ZENITHBANK",
    "purpose": "Zenith corporate-action announcement",
    "url": "https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"
  }
].map(x=>({...x,slot:({'C-G1':1,'C-G2':2,'C-Z1':3,'C-Z2':4,'C-Z3':5,'C-G3':6,'C-G4':7})[x.id]})).sort((a,b)=>a.slot-b.slot).map(Object.freeze));
export function primaryTarget(value){return PRIMARY_TARGETS.find(x=>x.id===value||x.url===value)??null;}
export function primaryPolicyAllows(entry,url){if(!PRIMARY_TARGETS.some(x=>x.url===url))return false;const cache=verifiedPolicyCache(entry);if(!cache.notPublished&&(!cache.body.length||!/^\s*user-agent\s*:/im.test(cache.text)))return false;return cache.notPublished||robotsAllows(cache.text,url,{maxCrawlDelay:10});}
