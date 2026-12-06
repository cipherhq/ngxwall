/** Reviewed local reference only; aliases never create instruments or sectors. */
export const TAGGING_POLICY_VERSION='rss-context-v2';
export const MAX_PROMPT_BYTES=65536;
export const TAG_SECTORS=Object.freeze(['Banking','Telecom','Oil & gas','Industrial goods','Consumer goods','Agriculture','Insurance','Financial services','Healthcare','Real estate','Macro']);
export const REVIEWED_ALIASES=Object.freeze({
 DANGREF:['Dangote Refinery','Dangote Petroleum Refinery','Dangote Petroleum Refinery and Petrochemicals'],
 ZENITHBANK:['Zenith Bank'],DANGCEM:['Dangote Cement'],DANGSUGAR:['Dangote Sugar'],OANDO:['Oando'],
 GTCO:['GTCO','Guaranty Trust Holding Company'],MTNN:['MTN Nigeria'],AIRTELAFRI:['Airtel Africa'],
 ACCESSCORP:['Access Holdings'],FIRSTHOLDCO:['FirstHoldCo','First HoldCo'],
 BUACEMENT:['BUA Cement'],BUAFOODS:['BUA Foods'],GEREGU:['Geregu Power'],SEPLAT:['Seplat Energy'],
 ARADEL:['Aradel Holdings'],TRANSCORP:['Transcorp'],TRANSPOWER:['Transcorp Power'],TRANSCOHOT:['Transcorp Hotels'],
 NESTLE:['Nestle Nigeria','Nestlé Nigeria'],UBA:['United Bank for Africa'],FIDELITYBK:['Fidelity Bank'],
 HBMNG:['HBM Nigeria'],STANBIC:['Stanbic IBTC Holdings'],NB:['Nigerian Breweries'],PRESCO:['Presco'],
 INTBREW:['International Breweries'],WEMABANK:['Wema Bank'],ETI:['Ecobank Transnational'],
 OKOMUOIL:['Okomu Oil Palm'],GUINNESS:['Guinness Nigeria'],FCMB:['FCMB Group'],UNILEVER:['Unilever Nigeria'],
 STERLINGNG:['Sterling Financial Holdings'],NGXGROUP:['Nigerian Exchange Group'],JBERGER:['Julius Berger Nigeria'],
 NASCON:['NASCON Allied Industries'],UACN:['UAC of Nigeria'],CUSTODIAN:['Custodian Investment'],JAIZBANK:['Jaiz Bank'],
 BETAGLAS:['Beta Glass'],UCAP:['United Capital'],NAHCO:['Nigerian Aviation Handling Company'],
 HONYFLOUR:['Honeywell Flour Mill','Honeywell Flour Mills'],FIDSON:['Fidson Healthcare'],PZ:['PZ Cussons Nigeria'],
 ABBEYBANK:['Abbey Bank'],SKYAVN:['Skyway Aviation Handling Company'],MECURE:['Mecure Industries'],
 VITAFOAM:['Vitafoam Nigeria'],NIDF:['Chapel Hill Denham Nig. Infras Debt Fund'],
});
const normalized=value=>value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const safeText=(value,max)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\x00-\x1f\x7f<>]/.test(value);
/** A full universe is mandatory. Overflows/ambiguous aliases fail before billing. */
export function companyReference(instruments,aliasRows,options={}){
 if(!Array.isArray(instruments)||instruments.length<1||instruments.length>2000)throw Error('Invalid company reference');
 const companies=new Map(),owners=new Map(),nameOwners=new Map();
 for(const row of instruments){
  if(!row||!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(row.symbol)||row.symbol!==row.symbol.toUpperCase()||!safeText(row.name,160)||companies.has(row.symbol))throw Error('Invalid company reference');
  const company={symbol:row.symbol,name:row.name.trim(),aliases:[]};companies.set(row.symbol,company);
  const symbolKey=normalized(row.symbol),oldSymbol=owners.get(symbolKey);if(oldSymbol&&oldSymbol!==row.symbol)throw Error('Ambiguous company reference');owners.set(symbolKey,row.symbol);
  const nameKey=normalized(company.name),names=nameOwners.get(nameKey)??new Set();names.add(row.symbol);nameOwners.set(nameKey,names);
 }
 for(const company of companies.values()){
  const key=normalized(company.name),existing=owners.get(key),multiple=nameOwners.get(key).size>1;
  if((multiple||existing&&existing!==company.symbol)&&!options.allowAmbiguousNames)throw Error('Ambiguous company reference');
  if(!multiple&&(!existing||existing===company.symbol))owners.set(key,company.symbol);
 }
 const aliases=aliasRows??[...companies.values()].flatMap(company=>[
  ...((REVIEWED_ALIASES[company.symbol]??[]).map(alias=>({symbol:company.symbol,alias}))),
  {symbol:company.symbol,alias:company.name.replace(/(?:[\s.,]+(?:P\.?L\.?C\.?|LIMITED|LTD\.?))+[\s.,]*$/i,'').trim()},
 ]);
 if(!Array.isArray(aliases)||aliases.length>16000)throw Error('Invalid aliases');
 const aliasOwners=new Map();for(const row of aliases){if(!row||!companies.has(row.symbol)||!safeText(row.alias,160))throw Error('Unknown company alias');const key=normalized(row.alias),set=aliasOwners.get(key)??new Set();set.add(row.symbol);aliasOwners.set(key,set);}
 for(const row of aliases){
  const company=companies.get(row.symbol),key=normalized(row.alias),existing=owners.get(key),ambiguous=aliasOwners.get(key).size>1||nameOwners.get(key)?.size>1||existing&&existing!==row.symbol;
  if(ambiguous){if(options.allowAmbiguousNames)continue;throw Error('Ambiguous company alias');}
  owners.set(key,row.symbol);
  if(key===normalized(company.name)||key===normalized(company.symbol)||company.aliases.some(alias=>normalized(alias)===key))continue;
  if(company.aliases.length>=8)throw Error('Company aliases exceed bound');company.aliases.push(row.alias.trim());
 }
 return [...companies.values()].sort((a,b)=>a.symbol.localeCompare(b.symbol)).map(company=>({...company,aliases:company.aliases.sort((a,b)=>a.localeCompare(b))}));
}
export const MACRO_SECTOR_GUIDANCE=Object.freeze([
 'CBN/rate changes can affect Banking and Financial services and the financing costs of leveraged Real estate, Industrial goods or Consumer goods; choose only evidence-supported affected sectors.',
 'FX/naira changes can affect import/export-sensitive Industrial goods, Consumer goods, Telecom, Agriculture or Oil & gas. Do not infer a company-specific FX exposure from a name.',
 'Inflation can affect Consumer goods, Agriculture and other sectors when costs, prices or purchasing power are described. Include Macro for an economy-wide story.',
 'Oil changes can affect upstream Oil & gas and fuel-input-sensitive sectors when the supplied evidence supports that link. Do not assign every sector mechanically.',
]);
