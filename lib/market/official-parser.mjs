/** Parse extracted NGX Daily Summary Price List (Equities) lines. The public
 * PDF has company descriptions rather than ticker symbols. Never guess: each
 * exact description must be resolved by an existing verified instrument map. */
export function officialSummaryUrl(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid trade date');
  const d=new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==date) throw new Error('Invalid trade date');
  const [year,month,day]=date.split('-');
  return `https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${day}-${month}-${year}.pdf`;
}
function number(value) {
  if (!/^\d{1,3}(?:,\d{3})*(?:\.\d{2})?$|^\d+(?:\.\d{2})?$/.test(value)) throw new Error('Invalid report number');
  const n=Number(value.replaceAll(',','')); if (!Number.isFinite(n) || n>Number.MAX_SAFE_INTEGER) throw new Error('Invalid report number'); return n;
}
export function parseOfficialSummary(text,date,instrumentMap) {
  if (typeof text!=='string' || text.length > 5_000_000 || !(instrumentMap instanceof Map)) throw new Error('Invalid report');
  const [year,month,day]=date.split('-');
  if (!text.includes(`Prices for Securities Traded as of ${day}/${month}/${year}`) || !text.includes('Price List (Equities)')) throw new Error('Report date or type mismatch');
  const lines=text.split(/\r?\n/); const output=[]; let table=false;
  for (const line of lines) {
    if (/S\/N\s+.+\s+MARKET CAP\(N[mM]\)\s+PRICE\s+%CHANGE\s+TRADES\s+VOLUME/i.test(line)) { table=true; continue; }
    if (/Price List \((?!Equities\))/i.test(line)) table=false;
    if (!table || !/^\s*\d+\s+[A-Za-z]/.test(line)) continue;
    const m=line.trim().match(/^\d+\s+(.+?)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+(-|[-+]?\d+(?:\.\d+)?)\s+([\d,]+)\s+([\d,]+)\s*$/);
    if (!m) throw new Error('Unsupported NGX report row');
    const name=m[1].trim(); const matches=instrumentMap.get(name);
    if (!Array.isArray(matches) || matches.length!==1 || !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(matches[0].symbol)) throw new Error('Unmapped or ambiguous NGX instrument');
    const marketCap=number(m[2])*1_000_000, close=number(m[3]), volume=number(m[6]);
    if (!Number.isSafeInteger(volume) || !Number.isFinite(marketCap) || marketCap>Number.MAX_SAFE_INTEGER || close<=0) throw new Error('Invalid report values');
    const changePct=m[4]==='-' ? null : Number(m[4]);
    if (changePct!==null && !Number.isFinite(changePct)) throw new Error('Invalid change');
    output.push({symbol:matches[0].symbol,name,sector:matches[0].sector??null,market:'NGX',currency:'NGN',tradeDate:date,close,open:null,high:null,low:null,volume,changePct,marketCap});
  }
  if (!output.length || new Set(output.map(x=>x.symbol)).size!==output.length) throw new Error('Empty or duplicate NGX report');
  return output;
}
