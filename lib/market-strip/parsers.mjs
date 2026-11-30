import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';
export const STRIP_URLS = Object.freeze({ nfem: 'https://www.cbn.gov.ng/api/GetAllNFEM_Rates', ntb: 'https://www.cbn.gov.ng/api/GetAllSecuritiesNTB', nbs: 'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials', brent: 'https://www.eia.gov/dnav/pet/hist/RBRTEd.htm' });
const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const fail = (s) => { throw new Error(`Strip source validation: ${s}`); };
function bounded(s, n = 4000000) { if (typeof s !== 'string' || Buffer.byteLength(s) > n || !s.length)
    fail('body bounds'); return s; }
function iso(y, m, d) { const out = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; if (!/^\d{4}-\d{2}-\d{2}$/.test(out) || new Date(out + 'T00:00:00Z').toISOString().slice(0, 10) !== out || y < 1980 || y > 2200)
    fail('date'); return out; }
function strictDate(s) { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s))
    fail('date'); return iso(+s.slice(0, 4), +s.slice(5, 7), +s.slice(8, 10)); }
function actual(d, today) { strictDate(today); if (d > today)
    fail('future observation'); return d; }
function named(s) { const m = String(s).trim().match(/^([A-Za-z]+)-(\d{1,2})-(\d{4})$/); if (!m)
    fail('month-name date'); const n = months.indexOf(m[1].toLowerCase()); if (n < 0)
    fail('month-name date'); return iso(+m[3], n + 1, +m[2]); }
function decimal(v, max = 1e9, zero = false, signed = false) { const s = String(v ?? '').trim(); if (!new RegExp(`^${signed ? '-?' : ''}\\d{1,12}(?:\\.\\d{1,20})?$`).test(s))
    fail('decimal'); const n = Number(s); if (!Number.isFinite(n) || n > max || n < (signed ? -max : 0) || (!zero && n === 0))
    fail('value bounds'); return s; }
function equalDecimal(a, b) { const canonical = v => { const s = String(v), negative = s.startsWith('-'), [whole, fraction = ''] = s.replace(/^-/, '').split('.'), w = String(BigInt(whole)), f = fraction.replace(/0+$/, ''); return `${negative && (w !== '0' || f) ? '-' : ''}${w}.${f}`; }; return canonical(a) === canonical(b); }
function latest(rows) { if (!rows.length)
    fail('no eligible observations'); const seen = new Map(); for (const r of rows) {
    const prev = seen.get(r.observedOn);
    if (prev && (!equalDecimal(prev.value, r.value) || prev.maturityOn !== r.maturityOn))
        fail('conflicting same-date observations');
    seen.set(r.observedOn, r);
} return [...seen.values()].sort((a, b) => b.observedOn.localeCompare(a.observedOn))[0]; }
function array(input) { const a = typeof input === 'string' ? JSON.parse(bounded(input, 3000000)) : input; if (!Array.isArray(a) || a.length < 1 || a.length > 20000)
    fail('record bounds'); return a; }
export function parseCbnNfem(input, today) { return [latest(array(input).map(r => ({ series: 'cbn_nfem_weighted_ngn_per_usd', value: decimal(r.weightedAvgRate, 1000000), observedOn: actual(named(r.ratedate), today), sourceUrl: STRIP_URLS.nfem })))]; }
export function parseCbnNtb(input, today) { const candidates = []; for (const r of array(input)) {
    if (String(r.securityType).trim().toUpperCase() !== 'NTB' || String(r.auction).trim().toLowerCase() !== 'primary market')continue;
    const tenor=String(r.tenor).trim(),targetTenor=/^364\s*(?:days?)?$/i.test(tenor);
    if(/^0*364(?:\D|$)/.test(tenor)&&!targetTenor)fail('NTB unrecognized 364-day tenor');
    if(!targetTenor)continue;
    candidates.push({ row: r, date: actual(named(r.auctionDate), today) });
} if (!candidates.length)
    fail('NTB no 364-day auction'); const newest = candidates.map(c => c.date).sort().at(-1); const selected = candidates.filter(c => c.date === newest && String(c.row.rateDescription).trim().toLowerCase() === 'issue'); if (!selected.length)
    fail('NTB latest issue convention'); const rows = selected.map(({ row: r, date }) => { const maturity = named(r.maturityDate); if (maturity <= date || Date.parse(maturity) - Date.parse(date) > 370 * 86400000)
    fail('NTB maturity'); const value = decimal(r.rate, 100, true); const bids = String(r.successfulBidRates ?? '').trim().match(/^(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)$/); if (!bids || !equalDecimal(decimal(bids[2], 100, true), value) || Number(bids[1]) > Number(bids[2]))
    fail('NTB successful-bid upper bound'); return { series: 'cbn_ntb_364_issue_pct', value, observedOn: date, maturityOn: maturity, sourceUrl: STRIP_URLS.ntb }; }); return [latest(rows)]; }
const plain = s => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function usDate(s) { const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (!m)
    fail('release date'); return iso(+m[3], +m[1], +m[2]); }
export function parseEiaBrent(html, today) { bounded(html, 2000000); if (!/<title>\s*Europe Brent Spot Price FOB\s*\(Dollars per Barrel\)\s*<\/title>/i.test(html))
    fail('EIA title/unit'); const tables = [...html.matchAll(/<table\b[^>]*summary\s*=\s*['"]Europe Brent Spot Price FOB\s*\(Dollars per Barrel\)['"][^>]*>([\s\S]*?)<\/table>/gi)]; if (tables.length !== 1)
    fail('EIA daily table'); const table = tables[0][1]; const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(m => plain(m[1])); if (headers.join('|') !== 'Week Of|Mon|Tue|Wed|Thu|Fri')
    fail('EIA weekday headers'); const rows = []; for (const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => plain(m[1]));
    if (!cells.some(Boolean))
        continue;
    if (cells.length !== 6)
        fail('EIA row columns');
    const m = cells[0].match(/^(\d{4}) ([A-Za-z]{3})-\s*(\d{1,2}) to ([A-Za-z]{3})-\s*(\d{1,2})$/);
    if (!m)
        fail('EIA week range');
    const mi = x => months.findIndex(n => n.slice(0, 3) === x.toLowerCase()) + 1;
    const start = iso(+m[1], mi(m[2]), +m[3]), end = iso(+m[1] + (mi(m[4]) < mi(m[2]) ? 1 : 0), mi(m[4]), +m[5]);
    const startDay = new Date(start + 'T00:00:00Z').getUTCDay(), endDay = new Date(end + 'T00:00:00Z').getUTCDay();
    if (startDay < 1 || startDay > 5 || endDay < startDay || endDay > 5 || Date.parse(end) - Date.parse(start) !== (endDay - startDay) * 86400000) fail('EIA week boundaries');
    const monday = Date.parse(start) - (startDay - 1) * 86400000;
    for (let i = 0; i < 5; i++) {
        if (/^(?:|NA|W|--?|N\/A)$/i.test(cells[i + 1]))
            continue;
        if (i + 1 < startDay || i + 1 > endDay) fail('EIA value outside published week range');
        const d = new Date(monday + i * 86400000).toISOString().slice(0, 10);
        rows.push({ series: 'eia_brent_spot_fob_usd_bbl', value: decimal(cells[i + 1], 10000, true), observedOn: actual(d, today), sourceUrl: STRIP_URLS.brent });
    }
} const text = plain(html), rel = [...html.matchAll(/<td\b[^>]*>\s*Release Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})\s*<\/td>/gi)].map(m => m[1]); const next = text.match(/Next Release Date:\s*(\d{1,2}\/\d{1,2}\/\d{4})/); const result = latest(rows); if (rel.length !== 1)
    fail('EIA release date'); result.releasedOn = actual(usDate(rel[0]), today); if (result.observedOn > result.releasedOn)
    fail('EIA release chronology'); if (next) {
    result.nextReleaseOn = usDate(next[1]);
    if (result.nextReleaseOn <= result.releasedOn)
        fail('EIA next release chronology');
} return [result]; }
export function officialCoverpageUrl(date) { strictDate(date); return `https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}.pdf`; }
// Official two-section layout verified offline against the saved admitted
// 2026-11-27 two-page COVERPAGE. Public fixtures use synthetic values only.
const ngxWeekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
function ngxDate(value,sessionDate){
 const m=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
 if(!m)fail('NGX date');
 const date=iso(+m[3],+m[2],+m[1]);
 if(date>sessionDate)fail('NGX future date column');
 return date;
}
function ngxNumber(value,max){
 if(!/^(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}$/.test(value))fail('NGX report number');
 const result=value.replaceAll(',','');
 if(!Number.isFinite(Number(result))||Number(result)<=0||Number(result)>max)fail('NGX value bounds');
 return result;
}
export function parseNgxCoverpage(text,sessionDate){
 bounded(text,1000000);strictDate(sessionDate);
 const formatted=`${sessionDate.slice(8)}/${sessionDate.slice(5,7)}/${sessionDate.slice(0,4)}`;
 const lines=text.split(/\r?\n/).map(s=>s.trim().replace(/\s+/g,' ')).filter(Boolean);
 const titles=lines.filter(s=>/^Daily Official List\b/i.test(s));
 if(titles.length!==1||!new RegExp(`^Daily Official List (?:For )?${formatted}$`,'i').test(titles[0]))fail('NGX report date/title');
 const prints=lines.filter(s=>/^Print Date\b/i.test(s));
 if(prints.length>1||prints.some(s=>s!==`Print Date ${formatted}`))fail('NGX print date');
 const heading='Market Capitalization and All Shares Index (Equities Only)';
 const sections=lines.map((s,i)=>s===heading?i:-1).filter(i=>i>=0);
 if(!sections.length)return parseLegacyNgxCoverpage(text,sessionDate);
 if(sections.length!==1||prints.length!==1||lines.some(s=>/^INDEX\s+(?:NAME\s+)?\d/i.test(s)))fail('NGX ambiguous index layout');
 const section=sections[0],boundary=lines.indexOf('Indices',section+1);
 if(boundary<0||lines[section+1]!=='Market Capitalization (N) Index Value')fail('NGX equities section boundary/header');
 const asiRows=new Map(),statistics=new Set();
 for(const line of lines.slice(section+2,boundary)){
  const stat=/^(Highest|Lowest|Average) Index Point: (\S+)$/.exec(line);
  if(stat){if(statistics.has(stat[1]))fail('NGX duplicate index statistic');ngxNumber(stat[2],1e9);statistics.add(stat[1]);continue;}
  const row=/^(Monday|Tuesday|Wednesday|Thursday|Friday) (\S+) (\S+) (\S+)$/.exec(line);
  if(!row)fail('NGX equities row columns');
  const date=ngxDate(row[2],sessionDate);
  if(ngxWeekdays[new Date(date+'T00:00:00Z').getUTCDay()]!==row[1]||asiRows.has(date))fail('NGX duplicate/date weekday row');
  ngxNumber(row[3],1e18); // Market capitalization is never the index value.
  asiRows.set(date,ngxNumber(row[4],1e9));
 }
 if(asiRows.size!==5||statistics.size!==3||!asiRows.has(sessionDate))fail('NGX incomplete equities index table');
 const footers=lines.filter(s=>/^Page \d+ of \d+$/.test(s)).map(s=>s.match(/^Page (\d+) of (\d+)$/).slice(1).map(Number));
 const total=footers[0]?.[1];
 if(!total||total>60||footers.length!==total||footers.some(([page,count],i)=>count!==total||page!==i+1))fail('NGX incomplete coverpage pages');
 const headers=lines.map((s,i)=>/^Symbol Description\b/.test(s)?i:-1).filter(i=>i>boundary);
 if(headers.length!==total)fail('NGX index date headers');
 let dates;
 for(const index of headers){
  const dateTokens=lines[index].replace(/^Symbol Description /,'').split(' '),weekdays=lines[index-1].split(' ');
  if(dateTokens.length!==5||weekdays.length!==5)fail('NGX index header columns');
  const current=dateTokens.map(d=>ngxDate(d,sessionDate));
  if(new Set(current).size!==5||new Set(weekdays).size!==5||current.some((d,i)=>ngxWeekdays[new Date(d+'T00:00:00Z').getUTCDay()].slice(0,3)!==weekdays[i]||!asiRows.has(d)))fail('NGX index date/weekday mismatch');
  if(dates&&dates.join('|')!==current.join('|'))fail('NGX conflicting repeated index header');
  dates=current;
 }
 const symbols=lines.map((s,i)=>/^NGX30(?:\s|$)/.test(s)?i:-1).filter(i=>i>=0);
 const descriptions=lines.map((s,i)=>/^NGX 30 Index\b/.test(s)?i:-1).filter(i=>i>=0);
 if(symbols.length!==1)fail('NGX unique NGX30 symbol');
 const symbol=symbols[0];
 if(symbol<=headers[0])fail('NGX30 table boundary');
 let row;
 if(lines[symbol]==='NGX30'){
  if(descriptions.length!==1||descriptions[0]!==symbol+1)fail('NGX30 code/description association');
  row=lines[symbol+1];
 }else{
  if(descriptions.length)fail('NGX duplicate NGX30 description');
  row=lines[symbol].replace(/^NGX30 /,'');
 }
 if(!/^NGX 30 Index /.test(row))fail('NGX30 explicit description');
 const numbers=row.replace(/^NGX 30 Index /,'').split(' ');
 if(numbers.length!==dates.length)fail('NGX30 value columns');
 const values=numbers.map(value=>ngxNumber(value,1e9)),position=dates.indexOf(sessionDate);
 if(position<0)fail('NGX exact session column');
 return [{series:'ngx_asi_price',value:asiRows.get(sessionDate),observedOn:sessionDate,sourceUrl:officialCoverpageUrl(sessionDate)},{series:'ngx_30_price',value:values[position],observedOn:sessionDate,sourceUrl:officialCoverpageUrl(sessionDate)}];
}
function parseLegacyNgxCoverpage(text, sessionDate) { bounded(text, 1000000); strictDate(sessionDate); const formatted = `${sessionDate.slice(8, 10)}/${sessionDate.slice(5, 7)}/${sessionDate.slice(0, 4)}`; if (!new RegExp(`DAILY OFFICIAL LIST\\s+(?:FOR\\s+)?${formatted.replaceAll('/', '\\/')}`, 'i').test(text))
    fail('NGX report date/title'); const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean); const head = lines.filter(s => /^INDEX\s+(?:NAME\s+)?\d{2}\/\d{2}\/\d{4}/i.test(s)); if (head.length !== 1)
    fail('NGX index date headers'); const dates = head[0].match(/\d{2}\/\d{2}\/\d{4}/g); for (const date of dates) {
    const d = iso(+date.slice(6), +date.slice(3, 5), +date.slice(0, 2));
    if (d > sessionDate)
        fail('NGX future date column');
} const position = dates.indexOf(formatted); if (position < 0 || new Set(dates).size !== dates.length)
    fail('NGX exact session column'); const defs = [['ngx_asi_price', /^(?:ASI\s+)?All[ -]Shares? Index\s+/i], ['ngx_30_price', /^NGX30\s+NGX 30 Index\s+/i]]; return defs.map(([series, re]) => { const found = lines.filter(s => re.test(s)); if (found.length !== 1)
    fail('NGX unique index label'); const nums = found[0].replace(re, '').split(/\s+/); if (nums.length !== dates.length)
    fail('NGX index columns'); const values = nums.map(n => decimal(n.replaceAll(',', ''), 1e9)); return { series, value: values[position], observedOn: sessionDate, sourceUrl: officialCoverpageUrl(sessionDate) }; }); }
export function discoverNbsRelease(html, today) { bounded(html, 2000000); const found = []; for (const chunk of html.split(/<span\b[^>]*class="resource-info"/i).slice(1)) {
    const title = plain(chunk.slice(0, chunk.indexOf('</span>')));
    const m = title.match(/\b([A-Za-z]+) (20\d{2}) CPI Report\b/i);
    if (!m)
        continue;
    const month = months.indexOf(m[1].toLowerCase()) + 1;
    if (!month)
        fail('NBS reference month');
    const href = chunk.match(/href="(https:\/\/microdata\.nigerianstat\.gov\.ng\/index\.php\/catalog\/154\/download\/\d+)"/);
    const release = chunk.match(/>Date<\/td>\s*<td>(\d{4}-\d{2}-\d{2})<\/td>/i);
    const referenceMonth = `${m[2]}-${String(month).padStart(2, '0')}`;
    if (!href || !release) {
        if (referenceMonth <= today.slice(0, 7))
            found.push({ referenceMonth, invalid: true, releasedOn: '', sourceUrl: '' });
        continue;
    }
    const releasedOn = strictDate(release[1]);
    if (releasedOn > today || referenceMonth > today.slice(0, 7))
        continue;
    if (releasedOn.slice(0, 7) < referenceMonth)
        fail('NBS release chronology');
    found.push({ sourceUrl: href[1], releasedOn, referenceMonth });
} if (!found.length)
    fail('NBS no eligible release'); found.sort((a, b) => b.referenceMonth.localeCompare(a.referenceMonth) || b.releasedOn.localeCompare(a.releasedOn)); const top = found[0]; if (top.invalid)
    fail('NBS latest release metadata'); if (found.some(r => r.referenceMonth === top.referenceMonth && r.releasedOn === top.releasedOn && r.sourceUrl !== top.sourceUrl))
    fail('NBS ambiguous release'); return top; }
function crc32(buf) { let crc = 0xffffffff; for (const b of buf) {
    crc ^= b;
    for (let i = 0; i < 8; i++)
        crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
} return (crc ^ 0xffffffff) >>> 0; }
/** Bounded ZIP central-directory reader. Never extracts paths or follows relationships. */
export function readBoundedZip(input, { maxEntries = 200, maxBytes = 30000000, maxEntryBytes = 10000000 } = {}) { const buf = Buffer.from(input); if (buf.length < 22 || buf.length > maxBytes)
    fail('ZIP compressed bounds'); let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
    } if (eocd < 0 || buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0 || buf.readUInt16LE(eocd + 8) !== buf.readUInt16LE(eocd + 10) || eocd + 22 + buf.readUInt16LE(eocd + 20) !== buf.length)
    fail('ZIP directory'); const count = buf.readUInt16LE(eocd + 10), size = buf.readUInt32LE(eocd + 12), offset = buf.readUInt32LE(eocd + 16); if (count < 1 || count > maxEntries || offset + size !== eocd)
    fail('ZIP directory bounds'); const entries = new Map(); let p = offset, total = 0; for (let i = 0; i < count; i++) {
    if (p + 46 > eocd || buf.readUInt32LE(p) !== 0x02014b50)
        fail('ZIP entry');
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), compressed = buf.readUInt32LE(p + 20), expanded = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42), attr = buf.readUInt32LE(p + 38);
    if (p + 46 + nl + xl + cl > eocd || flags & 1 || ![0, 8].includes(method) || expanded > maxEntryBytes || (total += expanded) > maxBytes || ((attr >>> 16) & 0xf000) === 0xa000)
        fail('ZIP unsafe entry');
    const name = buf.subarray(p + 46, p + 46 + nl).toString('utf8');
    if (!/^[A-Za-z0-9_ .\-/\[\]]+$/.test(name) || name.startsWith('/') || name.split('/').some(x => x === '..' || x === '') || entries.has(name))
        fail('ZIP path');
    if (local + 30 > offset || buf.readUInt32LE(local) !== 0x04034b50 || buf.readUInt16LE(local + 6) !== flags || buf.readUInt16LE(local + 8) !== method)
        fail('ZIP local header');
    const lnl = buf.readUInt16LE(local + 26), lxl = buf.readUInt16LE(local + 28), start = local + 30 + lnl + lxl;
    if (buf.subarray(local + 30, local + 30 + lnl).toString('utf8') !== name || start + compressed > offset)
        fail('ZIP local bounds');
    let body;
    try {
        body = method === 0 ? buf.subarray(start, start + compressed) : inflateRawSync(buf.subarray(start, start + compressed), { maxOutputLength: Math.max(expanded, 1) });
    }
    catch {
        fail('ZIP inflate');
    }
    if (body.length !== expanded || crc32(body) !== crc)
        fail('ZIP checksum/size');
    entries.set(name, body);
    p += 46 + nl + xl + cl;
} if (p !== offset + size)
    fail('ZIP extra directory'); return entries; }
export function readNbsZipDocuments(input) { const entries = readBoundedZip(input, { maxEntries: 8, maxBytes: 15000000, maxEntryBytes: 12000000 }); const names = [...entries.keys()]; const pdf = names.filter(n => /\.pdf$/i.test(n)), xlsx = names.filter(n => /\.xlsx$/i.test(n)); if (pdf.length !== 1 || xlsx.length !== 1 || names.length !== 2 || !/^%PDF-/.test(entries.get(pdf[0]).subarray(0, 8).toString('ascii')))
    fail('NBS release document pair'); return { pdf: entries.get(pdf[0]), xlsx: entries.get(xlsx[0]), pdfName: pdf[0], xlsxName: xlsx[0] }; }
const xmlParser = new XMLParser({ ignoreAttributes: false, parseTagValue: false, trimValues: false, processEntities: false });
function xml(buf) { const text = bounded(buf.toString('utf8'), 10000000); if (/<!DOCTYPE|<!ENTITY/i.test(text))
    fail('XML entities'); return xmlParser.parse(text); }
const many = x => x === undefined ? [] : Array.isArray(x) ? x : [x];
function textOf(x) { if (x === undefined)
    return ''; if (typeof x !== 'object')
    return String(x); return many(x.t).map(textOf).join('') + many(x.r).map(textOf).join('') + (x['#text'] ?? ''); }
/** PDF text must come from the paired admitted archive, extracted by the bounded caller. */
export function parseNbsWorkbook(input, metadata, pdfText, today) {
    if (!/^https:\/\/microdata\.nigerianstat\.gov\.ng\/index\.php\/catalog\/154\/download\/\d+$/.test(metadata.sourceUrl) || !/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(metadata.referenceMonth))
        fail('NBS metadata');
    actual(strictDate(metadata.releasedOn), today);
    if (metadata.referenceMonth > today.slice(0, 7) || metadata.releasedOn.slice(0, 7) < metadata.referenceMonth)
        fail('NBS chronology');
    const entries = readBoundedZip(input, { maxEntries: 200, maxBytes: 30000000, maxEntryBytes: 10000000 });
    if ([...entries.keys()].some(n => /vbaProject|activeX|embeddings\//i.test(n)))
        fail('NBS active workbook content'); // Relationships and externalLink caches are deliberately never resolved or evaluated.
    const shared = entries.get('xl/sharedStrings.xml');
    if (!shared)
        fail('NBS shared strings');
    const strings = many(xml(shared).sst?.si).map(textOf);
    if (strings.length > 50000)
        fail('NBS string bounds');
    const workbook = xml(entries.get('xl/workbook.xml') ?? Buffer.alloc(0));
    const sheets = many(workbook.workbook?.sheets?.sheet).filter(s => s['@_name'] === 'Table1' && (!s['@_state'] || s['@_state'] === 'visible'));
    if (sheets.length !== 1)
        fail('NBS visible Table1');
    const rels = xml(entries.get('xl/_rels/workbook.xml.rels') ?? Buffer.alloc(0));
    const links = many(rels.Relationships?.Relationship).filter(r => r['@_Id'] === sheets[0]['@_r:id'] && r['@_Type'] === 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet' && !r['@_TargetMode']);
    if (links.length !== 1 || !/^worksheets\/sheet\d+\.xml$/.test(links[0]['@_Target']))
        fail('NBS internal worksheet relationship');
    const target = 'xl/' + links[0]['@_Target'];
    const candidates = [];
    for (const [name, body] of entries) {
        if (name !== target)
            continue;
        const doc = xml(body), rows = many(doc.worksheet?.sheetData?.row);
        if (rows.length > 10000)
            fail('NBS row bounds');
        const cells = new Map();
        for (const row of rows) {
            for (const c of many(row.c)) {
                const address = c['@_r'];
                if (!/^[A-Z]{1,3}[1-9]\d{0,4}$/.test(address) || cells.has(address))
                    fail('NBS cell address');
                let value = c.v === undefined ? '' : String(c.v);
                if (c['@_t'] === 's') {
                    if (!/^\d+$/.test(value) || +value >= strings.length)
                        fail('NBS shared string index');
                    value = strings[+value];
                }
                else if (c['@_t'] === 'inlineStr')
                    value = textOf(c.is);
                cells.set(address, { value, type: c['@_t'] ?? 'n', formula: c.f !== undefined });
            }
        }
        const titles = [...cells].filter(([, c]) => /Table\s*1\s+Composite Consumer Price Index\s*\(Base:\s*2024\s*=\s*100\)/i.test(c.value));
        if (!titles.length)
            continue;
        if (titles.length !== 1)
            fail('NBS table title');
        const titleRow = +titles[0][0].match(/\d+/)[0];
        const group = [...cells].filter(([a, c]) => +a.match(/\d+/)[0] === titleRow + 1 && /^All Items Index$/i.test(c.value.trim()));
        if (group.length !== 1)
            fail('NBS all-items header');
        const groupCol = group[0][0].replace(/\d+/, '');
        const colNumber = s => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
        const groupN = colNumber(groupCol);
        const nextGroup = [...cells].filter(([a, c]) => +a.match(/\d+/)[0] === titleRow + 1 && c.value.trim() && colNumber(a.replace(/\d+/, '')) > groupN).map(([a]) => colNumber(a.replace(/\d+/, ''))).sort((a, b) => a - b)[0] ?? groupN + 5;
        const yoy = [...cells].filter(([a, c]) => +a.match(/\d+/)[0] === titleRow + 2 && colNumber(a.replace(/\d+/, '')) >= groupN && colNumber(a.replace(/\d+/, '')) < nextGroup && /^Year-on change\s*\(%\)$/i.test(c.value.trim()));
        if (yoy.length !== 1)
            fail('NBS YoY header');
        const yoyCol = yoy[0][0].replace(/\d+/, '');
        if (![...cells].some(([, c]) => c.value === 'Weights'))
            fail('NBS weights header');
        let year;
        const found = [];
        for (const row of rows) {
            const nr = +row['@_r'];
            if (nr <= titleRow + 3)
                continue;
            const yc = cells.get('A' + nr)?.value?.trim();
            if (yc) {
                if (!/^20\d{2}$/.test(yc)) {
                    year = undefined;
                    continue;
                }
                year = yc;
            }
            const monthName = cells.get('B' + nr)?.value?.trim().toLowerCase();
            const month = months.findIndex(n => n === monthName || n.slice(0, 3) === monthName) + 1;
            if (!month || !year)
                continue;
            const period = `${year}-${String(month).padStart(2, '0')}`;
            const cell = cells.get(yoyCol + nr);
            if (period !== metadata.referenceMonth)
                continue;
            if (!cell || !['n', ''].includes(cell.type) || !cell.value)
                fail('NBS missing cached numerical value');
            const value = decimal(cell.value, 1000, true, true);
            if (Number(value) < -100) fail('NBS impossible year-on-year rate');
            found.push({ series: 'nbs_headline_yoy_base2024', value, observedOn: iso(+year, month, 1), referenceMonth: period, releasedOn: metadata.releasedOn, sourceUrl: metadata.sourceUrl });
        }
        if (found.length !== 1)
            fail('NBS reference row uniqueness');
        candidates.push(found[0]);
    }
    if (candidates.length !== 1)
        fail('NBS unique headline table');
    const result = candidates[0];
    bounded(pdfText, 2000000);
    const normalized = pdfText.replace(/\s+/g, ' '), monthName = months[+metadata.referenceMonth.slice(5) - 1], year = metadata.referenceMonth.slice(0, 4), round = Number(result.value).toFixed(2).replace('.', '\\.');
    const weightYears=[...normalized.matchAll(/\b(?:weights?\s+reference\s+period\s*(?:is|:|=)|expenditure\s+weights?\s*(?:(?:reference\s+(?:period|year))?\s*(?:is|:|=))?)\s*(20\d{2})\b/gi)].map(match=>match[1]);
    if(!weightYears.length||weightYears.some(weightYear=>weightYear!=='2023'))fail('NBS unrecognized weight reference period');
    if (!new RegExp(`${monthName}\\s*,?\\s*${year}`, 'i').test(normalized) || !/2024\s*(?:=|as (?:the )?base)/i.test(normalized) || !new RegExp(`${monthName}\\s*,?\\s*${year}[^.%]{0,80}?(?:the )?(?:headline(?: inflation)?(?: rate)?|all[ -]items)[^.%]{0,120}?${round}\\s*(?:%|percent)`, 'i').test(normalized) || !/year[ -]on[ -]year/i.test(normalized))
        fail('NBS PDF headline/base/weights cross-check');
    return [result];
}
export function parseNbsReleaseZip(input, metadata, pdfText, today) { const documents = readNbsZipDocuments(input); return parseNbsWorkbook(documents.xlsx, metadata, pdfText, today); }
