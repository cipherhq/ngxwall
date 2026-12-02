import {companyReference} from './reference.mjs';

// Match explicit words only; ticker symbols remain case-sensitive to avoid
// interpreting ordinary words such as "total" as ticker mentions.
export function matchArticleTickers(article,instruments){
 const companies=companyReference(instruments);
 const text=[article.headline,article.excerpt].filter(s=>typeof s==='string').join(' ').normalize('NFKC');
 const fold=s=>s.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const body=` ${fold(text)} `, found=[];
 for(const company of companies){
  const symbol=company.symbol.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  const symbolMatch=new RegExp(`(?<![\\p{L}\\p{N}])${symbol}(?![\\p{L}\\p{N}])`,'u').test(text);
  const names=[company.name,...company.aliases].map(fold).filter(name=>name.length>=5&&name.includes(' '));
  if(symbolMatch||names.some(name=>body.includes(` ${name} `)))found.push(company.symbol);
 }
 return found;
}

export function reconcileArticleTickers(article,instruments,tickers){
 const matches=matchArticleTickers(article,instruments);
 const grounded=tickers.filter(t=>matches.includes(t.symbol));
 for(const symbol of matches)if(grounded.length<12&&!grounded.some(t=>t.symbol===symbol))grounded.push({symbol,direction:'neutral'});
 return grounded;
}
