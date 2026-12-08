import {companyReference,REVIEWED_ALIASES} from './reference.mjs';

// Full names and reviewed aliases are case-insensitive. Bare ticker symbols
// are case-sensitive; common words require an explicit exchange or $ marker.
export function matchArticleTickers(article,instruments){
 const companies=companyReference(instruments,undefined,{allowAmbiguousNames:true});
 const text=[article.headline,article.excerpt].filter(s=>typeof s==='string').join(' ').normalize('NFKC');
 const fold=s=>s.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const body=` ${fold(text)} `, hits=[];
 const nameOwners=new Map();for(const c of companies)for(const label of [c.symbol,c.name,...c.aliases,...(REVIEWED_ALIASES[c.symbol]??[])]){const key=fold(label),owners=nameOwners.get(key)??new Set();owners.add(c.symbol);nameOwners.set(key,owners);}
 const generic=new Set(['TOTAL','ACCESS','UNITY','ACADEMY']);
 for(const company of companies){
  const symbol=company.symbol.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const marker=`(?:\\$|NGX\\s*[:.]\\s*)${symbol}(?![\\p{L}\\p{N}])`;
  const bare=`(?<![\\p{L}\\p{N}])${symbol}(?![\\p{L}\\p{N}])`;
  if(new RegExp(marker,'u').test(text))hits.push({symbol:company.symbol,explicit:true});
  // Cornerstone is a common word; require the reviewed insurer or AIICO merger context.
  if(company.symbol==='CORNERST'&&/\b(?:cornerstone\s+insurance|aiico\s*(?:-|and|,)\s*cornerstone|cornerstone\s*(?:-|and|,)\s*aiico)\b/iu.test(text))hits.push({symbol:company.symbol,explicit:true});
  if(!generic.has(company.symbol))for(const hit of text.matchAll(new RegExp(bare,'gu'))){
   const prefix=fold(text.slice(0,hit.index)),start=1+prefix.length+(prefix?1:0);
   hits.push({symbol:company.symbol,start,end:start+fold(hit[0]).length});
  }
  const reviewed=new Set((REVIEWED_ALIASES[company.symbol]??[]).map(fold));
  // Fidelity Bank Ghana is a different issuer; its name is not evidence for
  // the Nigerian FIDELITYBK listing. An explicit ticker marker still applies.
  const foreignFidelity=company.symbol==='FIDELITYBK'&&/\bfidelity\s+bank\s+ghana\b/iu.test(text); 
  for(const name of [company.name,...company.aliases,...(REVIEWED_ALIASES[company.symbol]??[])].map(fold).filter(n=>n.length>=5&&(n.includes(' ')||reviewed.has(n))&&!(nameOwners.get(n)?.size>1)&&!(foreignFidelity&&n==='fidelity bank'))){
   const needle=` ${name} `;let pos=body.indexOf(needle);
   while(pos!==-1){hits.push({symbol:company.symbol,start:pos+1,end:pos+1+name.length});pos=body.indexOf(needle,pos+1);}
  }
 }
 // A longer, more specific company name supersedes a brand inside its span.
 const matched=hits.filter(h=>h.explicit||!hits.some(other=>!other.explicit&&other.symbol!==h.symbol&&other.start<=h.start&&other.end>=h.end&&(other.end-other.start)>(h.end-h.start)));
 return companies.filter(c=>matched.some(h=>h.symbol===c.symbol)).map(c=>c.symbol);
}

// These subsidiary mentions provide navigation, not a directional parent call.
function subsidiaryLinks({headline,excerpt}){
 const context=[headline,excerpt].join(" ");
 const links=[];
 // Short issuer brands are navigation evidence only. Do not promote a
 // model's inferred direction when the full issuer is absent.
 if(/\bAXA\s*Mansard\b/iu.test(context))links.push('MANSARD');
 if(/\bMay\s+(?:and|&)\s+Baker\s+Nigeria\b/iu.test(context))links.push('MAYBAKER');
 if(/\beTranzact\s+International\b/iu.test(context))links.push('ETRANZACT');
 if(/\bJapaul\s+Gold\s+and\s+Ventures\b/iu.test(context))links.push('JAPAULGOLD');
 if(/\b(?:SUNU\s+Assurance|SUNUAssurances)\s+Nigeria\b/iu.test(context))links.push('SUNUASSUR');
 // Currency references and the pronoun "us" do not identify a US subsidiary.
 const geography=context.replace(/\bUS(?=\s*(?:dollars?\b|\$))/gu,'').replace(/\bus\b/gu,'');
 if (/\bMTN\b/u.test(headline)&&/\b(?:NGX|Nigerian Exchange)\b/iu.test(headline)
     && /\b(?:stocks?|shares?|equities|gainers?|losers?|losses|rally|sell-off)\b/iu.test(headline)
     && !/\b(?:MTN Group|South Africa|Ghana|Uganda|Rwanda|Cameroon|Zambia|JSE)\b/iu.test(context)) links.push('MTNN');
 if (/\bFirstBank\b/iu.test(headline) && !/\b(?:Ghana|UK|United Kingdom|Sierra Leone|Gambia|Guinea|DRC|Congo|US|USA)\b/iu.test(geography)) links.push('FIRSTHOLDCO');
 if (/\bSterling Bank\b/iu.test(headline) && !/\b(?:Canada|US|USA|UK|Ghana|Philippines|Bancorp)\b/iu.test(geography)) links.push('STERLINGNG');
 return links;
}

export function reconcileArticleTickers(article,instruments,tickers){
 const matches=matchArticleTickers(article,instruments);
 const grounded=tickers.filter(t=>matches.includes(t.symbol));
 for(const symbol of matches)if(grounded.length<12&&!grounded.some(t=>t.symbol===symbol))grounded.push({symbol,direction:'neutral'});
 for(const symbol of subsidiaryLinks(article)){
  if(grounded.length<12 && instruments.some(i=>i.symbol===symbol) && !grounded.some(t=>t.symbol===symbol)) grounded.push({symbol,direction:'neutral'});
 }
 return grounded;
}
