/** Parse same-day NGX Shares Outstanding PDF using column coordinates. Fail
 * closed on unknown layouts, missing page markers, or ambiguous identities. */
export function parseOfficialShares(pages,date) {
 if (!Array.isArray(pages) || !pages.length || pages.length>60 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('Invalid shares report');
 const [year,month,day]=date.split('-'), names=new Map(), symbols=new Set();
 for (let index=0;index<pages.length;index++) {
  const page=pages[index]; if(!Array.isArray(page) || page.some(x=>typeof x.text!=='string' || !Number.isFinite(x.x) || !Number.isFinite(x.y))) throw Error('Invalid shares page');
  if(!page.some(x=>x.text===`List of Equities as of Date ${day}/${month}/${year}`)) throw Error('Shares date mismatch');
  const footer=page.filter(x=>x.y<45).sort((a,b)=>a.x-b.x).map(x=>x.text).join(' ').replace(/\s+/g,' ');
  if(!footer.includes(`Page ${index+1} of ${pages.length}`)) throw Error('Incomplete shares pages');
  const tickers=page.filter(x=>x.x>=27 && x.x<=29 && /^[A-Z][A-Z0-9.-]{0,19}$/.test(x.text));
  for(const row of tickers){
   const symbol=row.text;
   const parts=page.filter(x=>x.x>=91 && x.x<=94 && x.y>=row.y-10 && x.y<=row.y+2).sort((a,b)=>b.y-a.y);
   const name=parts.map(x=>x.text).join(' ').replace(/\s+/g,' ').trim();
   const numbers=page.filter(x=>x.y>=row.y-2 && x.y<=row.y+2 && x.x>=260 && x.x<560);
   if(!name || !/^[A-Z0-9 .&/(),-]+$/.test(name) || !numbers.some(x=>x.x>=390&&x.x<460&&/^[\d,]+$/.test(x.text)) || !numbers.some(x=>x.x>=460&&/^[\d,]+\.\d{2}$/.test(x.text)) || names.has(name) || symbols.has(symbol)) throw Error('Ambiguous shares row');
   names.set(name,[{symbol,sector:null}]);symbols.add(symbol);
  }
 }
 if(!names.size || names.size!==symbols.size) throw Error('Incomplete shares report');
 return {names,symbols};
}
