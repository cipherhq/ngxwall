export class UnknownNgxInstrumentError extends Error {}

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
export function officialSharesUrl(date) {
  officialSummaryUrl(date); // Same strict calendar-date validation.
  const [year,month,day]=date.split('-');
  return `https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20${day}-${month}-${year}.pdf`;
}
function number(value) {
  if (!/^\d{1,3}(?:,\d{3})*(?:\.\d{2})?$|^\d+(?:\.\d{2})?$/.test(value)) throw new Error('Invalid report number');
  const n=Number(value.replaceAll(',','')); if (!Number.isFinite(n) || n>Number.MAX_SAFE_INTEGER) throw new Error('Invalid report number'); return n;
}
/** NGX reports market capitalization in millions with two decimal places.
 * Convert its integer hundredths directly to naira; binary floating-point
 * multiplication can introduce fractions that conflict with numeric(24,2). */
function marketCapitalization(value) {
  number(value); // Keep the same grouping and numeric validation.
  const exact=BigInt(value.replaceAll(',','').replace('.',''))*10_000n;
  if (exact>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Invalid report market cap');
  return Number(exact);
}
/** Validate a current post-close edition and extract its explicit trade date. */
export function summaryReportDate(text,printedDate) {
  if (typeof text!=='string' || text.length>5_000_000) throw new Error('Invalid report');
  officialSummaryUrl(printedDate);
  const [year,month,day]=printedDate.split('-');
  const dates=[...text.matchAll(/Prices for Securities Traded as of (\d{2})\/(\d{2})\/(\d{4})/g)];
  if (!dates.length) throw new Error('Missing report trade date');
  const reportDate=`${dates[0][3]}-${dates[0][2]}-${dates[0][1]}`;
  officialSummaryUrl(reportDate);
  if (reportDate>printedDate || dates.some(m=>`${m[3]}-${m[2]}-${m[1]}`!==reportDate)) throw new Error('Conflicting report trade date');
  const printed=[...text.matchAll(/Printed (\d{2}\/\d{2}\/\d{4}) (\d{2}):(\d{2}):(\d{2})(?:\.\d+)?/g)];
  if (!printed.length || printed.some(m=>m[1]!==`${day}/${month}/${year}` || Number(m[2])<16 || Number(m[2])>23 || Number(m[3])>59 || Number(m[4])>59)) throw new Error('NGX report is not a current post-close edition');
  return reportDate;
}
export function parseOfficialSummary(text,date,instrumentMap,verifiedUniverse,printedDate=date) {
  return parseOfficialSummaryDetailed(text,date,instrumentMap,verifiedUniverse,printedDate).records;
}
export function parseOfficialSummaryDetailed(text,date,instrumentMap,verifiedUniverse,printedDate=date,allowSameDayTruncation=false) {
  if (typeof text!=='string' || text.length > 5_000_000 || !(instrumentMap instanceof Map)) throw new Error('Invalid report');
  if (!(verifiedUniverse instanceof Set) || verifiedUniverse.size===0 || [...verifiedUniverse].some(symbol=>!(/^[A-Z0-9][A-Z0-9.-]{0,19}$/).test(symbol))) throw new Error('Authoritative NGX universe is unavailable');
  const [year,month,day]=date.split('-');
  if (!text.includes(`Prices for Securities Traded as of ${day}/${month}/${year}`) || !text.includes('Price List (Equities)')) throw new Error('Report date or type mismatch');
  if (summaryReportDate(text,printedDate)!==date) throw new Error('Report date mismatch');
  const lines=text.split(/\r?\n/); const output=[]; let table=false, started=false, finished=false, mutual=false, rowNumber=0;
  let totalTrades=0,totalVolume=0,mutualFundsSkipped=0;
  for (const line of lines) {
    if (/^\s*PRICES FOR MUTUAL FUND SECURITIES\s*$/i.test(line)) { mutual=true; continue; }
    if (/^\s*EQUITIES TOTALS\s+/.test(line)) {
      if (!started || finished) throw new Error('Invalid NGX report totals');
      const totals=line.trim().match(/^EQUITIES TOTALS\s+([\d,]+)\s+([\d,]+)\s*$/);
      if (!totals || number(totals[1])!==totalTrades || number(totals[2])!==totalVolume) throw new Error('Incomplete NGX report totals');
      finished=true; table=false; break;
    }
    if (/S\/N(?:\s+.*?)?\s+MARKET CAP\(N[mM]\)\s+PRICE\s+%CHANGE\s+TRADES\s+VOLUME/i.test(line)) { table=true; started=true; continue; }
    if (/Price List \((?!Equities\))/i.test(line)) {
      if (started && !finished) throw new Error('Missing NGX equities totals');
      table=false;
    }
    if (!table || !/^\s*\d+\s+[A-Za-z]/.test(line)) continue;
    const m=line.trim().match(/^(\d+)\s+(.+?)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+(-|[-+]?\d+(?:\.\d+)?)\s+([\d,]+)\s+([\d,]+)\s*$/);
    if (!m || Number(m[1]) !== ++rowNumber) throw new Error('Unsupported or incomplete NGX report row');
    const name=m[2].trim();
    const marketCap=marketCapitalization(m[3]), close=number(m[4]), trades=number(m[6]), volume=number(m[7]);
    if (!Number.isSafeInteger(trades) || !Number.isSafeInteger(volume) || !Number.isFinite(marketCap) || marketCap>Number.MAX_SAFE_INTEGER || close<=0) throw new Error('Invalid report values');
    totalTrades+=trades;totalVolume+=volume;
    if (!Number.isSafeInteger(totalTrades) || !Number.isSafeInteger(totalVolume)) throw new Error('Invalid report totals');
    const changePct=m[5]==='-' ? null : Number(m[5]);
    if (changePct!==null && !Number.isFinite(changePct)) throw new Error('Invalid change');
    if (mutual) { mutualFundsSkipped++; continue; }
    let canonicalName=name, matches=instrumentMap.get(name);
    // NGX's price-list issuer column can truncate at 30 characters. This is
    // safe only when the caller verified the shares listing is from this day.
    if (matches===undefined && allowSameDayTruncation && name.length===30) {
      const candidates=[...instrumentMap.entries()].filter(([full])=>full.startsWith(name+' '));
      if (candidates.length>1) throw new Error('Ambiguous NGX instrument');
      if (candidates.length===1) [canonicalName,matches]=candidates[0];
    }
    if (matches===undefined) throw new UnknownNgxInstrumentError('Unmapped NGX instrument');
    if (!Array.isArray(matches) || matches.length!==1 || !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(matches[0].symbol)) throw new Error('Ambiguous NGX instrument');
    output.push({symbol:matches[0].symbol,name:canonicalName,sector:matches[0].sector??null,market:'NGX',currency:'NGN',tradeDate:date,close,open:null,high:null,low:null,volume,changePct,marketCap});
  }
  if (!finished || !mutual || !output.length || new Set(output.map(x=>x.symbol)).size!==output.length || output.length!==verifiedUniverse.size || output.some(row=>!verifiedUniverse.has(row.symbol))) throw new Error('Incomplete or duplicate NGX report');
  return {records:output,mutualFundsSkipped};
}
