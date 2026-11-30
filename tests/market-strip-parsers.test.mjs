import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseCbnNfem, parseCbnNtb, parseEiaBrent, parseNgxCoverpage, discoverNbsRelease, readBoundedZip, readNbsZipDocuments, parseNbsWorkbook } from '../lib/market-strip/parsers.mjs';
const today = '2026-11-29';
const fx = (date, value) => ({ ratedate: date, weightedAvgRate: value, closingrate: '9999' });
const ntb = (overrides = {}) => ({ securityType: 'NTB', auction: 'Primary Market', rateDescription: 'Issue', tenor: '364', auctionDate: 'November-25-2026', maturityDate: 'November-25-2027', rate: '16.6000', trueYield: '99', successfulBidRates: '15.0000 - 16.6000', ...overrides });
test('NFEM selects maximum actual date, decimal precision, correct weighted convention and duplicate identity', () => { assert.deepEqual(parseCbnNfem([fx('November-27-2026', '1367.4529'), fx('November-20-2026', '1300'), fx('November-27-2026', '1367.452900')], today).map(r => [r.value, r.observedOn]), [['1367.452900', '2026-11-27']]); });
test('NFEM rejects conflicting dates, future/rollover/unknown months and unsafe numeric input', () => { for (const rows of [[fx('November-27-2026', '1'), fx('November-27-2026', '2')], [fx('December-01-2026', '1')], [fx('February-30-2026', '1')], [fx('Foo-01-2026', '1')], [fx('November-27-2026', 0)], [fx('November-27-2026', '1e3')]])
    assert.throws(() => parseCbnNfem(rows, today)); });
test('NTB recognizes bare364 and normalized DAY/DAYS and latest auction without percent scaling', () => { for (const tenor of ['364', '364DAY', '364 DAY', '364 DAYS', ' 364 Days ']) {
    const r = parseCbnNtb([ntb({ tenor }), ntb({ auctionDate: 'November-11-2026', maturityDate: 'November-11-2027' })], today)[0];
    assert.equal(r.value, '16.6000');
    assert.equal(r.observedOn, '2026-11-25');
    assert.equal(r.maturityOn, '2027-11-25');
} });
test('NTB rejects adjacent tenor, latest missing Issue, upper-bound inconsistency and same-date conflict', () => { for (const rows of [[ntb({ tenor: '365' })], [ntb({ rateDescription: 'Other' })], [ntb({ successfulBidRates: '15 - 17' })], [ntb(), ntb({ rate: '17', successfulBidRates: '15 - 17' })], [ntb({ maturityDate: 'November-24-2026' })]])
    assert.throws(() => parseCbnNtb(rows, today)); assert.equal(parseCbnNtb([ntb({ rate: '0', successfulBidRates: '0 - 0' })], today)[0].value, '0'); });
const eia = (rows, release = '11/25/2026', next = '12/2/2026') => `<title>Europe Brent Spot Price FOB (Dollars per Barrel)</title><table SUMMARY="Europe Brent Spot Price FOB (Dollars per Barrel)"><tr>${['Week Of', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map(x => `<th>${x}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</table><td>Release Date: ${release}</td><td>Next Release Date: ${next}</td>`;
test('EIA selects actual Tuesday, ignores missing cells, keeps release dates distinct', () => { const r = parseEiaBrent(eia([['2026 Nov-23 to Nov-27', '91.20', '91.80', '', 'NA', 'W']]), today)[0]; assert.equal(r.observedOn, '2026-11-24'); assert.equal(r.value, '91.80'); assert.equal(r.releasedOn, '2026-11-25'); assert.equal(r.nextReleaseOn, '2026-12-02'); });
test('EIA reconstructs shortened holiday weeks by weekday headers, never shifts cells to range start', () => {
    assert.equal(parseEiaBrent(eia([['2026 Nov-24 to Nov-27', '', '91.80', '', '', '']], '11/28/2026', '12/2/2026'), today)[0].observedOn, '2026-11-24');
    assert.equal(parseEiaBrent(eia([['2026 Nov-23 to Nov-26', '90', '91', '', '92', '']], '11/28/2026', '12/2/2026'), today)[0].observedOn, '2026-11-26');
    assert.throws(() => parseEiaBrent(eia([['2026 Nov-24 to Nov-27', '90', '91', '', '', '']], '11/28/2026', '12/2/2026'), today));
});
test('EIA derives cross-year weekday dates and rejects bad ranges, title, future and conflict', () => { const r = parseEiaBrent(eia([['2025 Dec-29 to Jan- 2', '60', '61', '62', '', '63']], '1/7/2026', '1/14/2026'), today)[0]; assert.equal(r.observedOn, '2026-01-02'); for (const h of [eia([['2026 Nov-24 to Nov-28', '1', '', '', '', '']]), eia([['2026 Nov-23 to Nov-27', '1', '', '', '', '']]).replace('FOB (Dollars', 'Futures (Dollars'), eia([['2026 Nov-23 to Nov-27', '1', '', '', '', ''], ['2026 Nov-23 to Nov-27', '2', '', '', '', '']]), eia([['2026 Nov-30 to Dec- 4', '1', '', '', '', '']])])
    assert.throws(() => parseEiaBrent(h, today)); });
// Explicitly synthetic NGX layout; no premerge request or actual-format validation implied.
const ngx = 'DAILY OFFICIAL LIST FOR 27/11/2026\nINDEX NAME 26/11/2026 27/11/2026\nASI All Shares Index 100,000.10 101,000.20\nNGX30 NGX 30 Index 3,000.10 3,001.20';
test('NGX exact dated paired indices reject ambiguity, wrong date and missing boundaries', () => { assert.deepEqual(parseNgxCoverpage(ngx, '2026-11-27').map(r => r.value), ['101000.20', '3001.20']); for (const s of [ngx.replace('27/11/2026', '26/11/2026'), ngx + '\nNGX30 NGX 30 Index 3000 3001', ngx.replace('INDEX NAME', 'OTHER'), ngx.replace('3,001.20', '--')])
    assert.throws(() => parseNgxCoverpage(s, '2026-11-27')); });
const nbs = (month, year, id, date) => `<span class="resource-info">${month} ${year} CPI Report</span><a href="https://microdata.nigerianstat.gov.ng/index.php/catalog/154/download/${id}">ZIP</a><td>Date</td><td>${date}</td>`;
test('NBS discovers latest dated eligible release, no hardcoded ID, future releases excluded', () => { const r = discoverNbsRelease(nbs('September', 2026, 22, '2026-10-15') + nbs('October', 2026, 33, '2026-11-16') + nbs('November', 2026, 44, '2026-12-16'), today); assert.equal(r.referenceMonth, '2026-10'); assert.equal(r.sourceUrl.endsWith('/33'), true); assert.throws(() => discoverNbsRelease(nbs('October', 2026, 33, 'bad') + nbs('September', 2026, 22, '2026-10-15'), today)); assert.throws(() => discoverNbsRelease(nbs('October', 2026, 33, '2026-11-16') + nbs('October', 2026, 34, '2026-11-16'), today)); });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) {
    c ^= b;
    for (let i = 0; i < 8; i++)
        c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
} return (c ^ 0xffffffff) >>> 0; }
function zip(entries) { const local = [], central = []; let offset = 0; for (const [name, value] of Object.entries(entries)) {
    const n = Buffer.from(name), b = Buffer.from(value), d = deflateRawSync(b), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(crc32(b), 14);
    h.writeUInt32LE(d.length, 18);
    h.writeUInt32LE(b.length, 22);
    h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc32(b), 16);
    c.writeUInt32LE(d.length, 20);
    c.writeUInt32LE(b.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(offset, 42);
    local.push(h, n, d);
    central.push(c, n);
    offset += h.length + n.length + d.length;
} const cd = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16); return Buffer.concat([...local, cd, end]); }
const metadata = { sourceUrl: 'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/download/9999', releasedOn: '2026-11-16', referenceMonth: '2026-10' };
const pdf = 'October 2026, 2024 = 100, expenditure weights 2023. In October 2026 headline inflation year-on-year 14.06%';
const cell = (r, value, type = '') => `<c r="${r}" ${type ? `t="${type}"` : ''}><v>${value}</v></c>`;
function workbook({ value = '14.062537822949821', header = 'Year-on change (%)', base = '2024', formula = false } = {}) { return zip({ 'xl/workbook.xml': '<workbook><sheets><sheet name="Table1" r:id="r1"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet8.xml"/></Relationships>', 'xl/sharedStrings.xml': `<sst>${[`Table 1 Composite Consumer Price Index (Base: ${base} = 100)`, 'All Items Index', 'All Items less Farm Produce', header, 'Weights', 'September', 'October'].map(s => `<si><t>${s}</t></si>`).join('')}</sst>`, 'xl/worksheets/sheet8.xml': `<worksheet><sheetData><row r="1">${cell('A1', 0, 's')}</row><row r="2">${cell('C2', 1, 's')}${cell('H2', 2, 's')}</row><row r="3">${cell('F3', 3, 's')}</row><row r="4">${cell('B4', 4, 's')}</row><row r="10">${cell('A10', 2026)}${cell('B10', 5, 's')}${cell('F10', '14.62')}</row><row r="11">${cell('B11', 6, 's')}<c r="F11">${formula ? '<f>EXTERNAL()</f>' : ''}${value === null ? '' : `<v>${value}</v>`}</c></row></sheetData></worksheet>` }); }
test('NBS follows validated internal Table1 identity, dynamic headers/rows, carried year and cached numeric formula only', () => { for (const formula of [true, false]) {
    const r = parseNbsWorkbook(workbook({ formula }), metadata, pdf, today)[0];
    assert.equal(r.value, '14.062537822949821');
    assert.equal(r.referenceMonth, '2026-10');
    assert.equal(r.observedOn, '2026-10-01');
} assert.equal(parseNbsWorkbook(workbook({ value: '0' }), metadata, pdf.replace('14.06%', '0.00%'), today)[0].value, '0');
    assert.equal(parseNbsWorkbook(workbook({ value: '-0.25' }), metadata, pdf.replace('14.06%', '-0.25%'), today)[0].value, '-0.25');
    assert.throws(() => parseNbsWorkbook(workbook({ value: '-100.01' }), metadata, pdf.replace('14.06%', '-100.01%'), today)); });
test('NBS rejects wrong metric/base, uncached formula, mismatched PDF and external source metadata', () => { for (const opts of [{ header: 'Month-on change (%)' }, { base: '2009' }, { formula: true, value: null }, { value: '#REF!' }])
    assert.throws(() => parseNbsWorkbook(workbook(opts), metadata, pdf, today)); assert.throws(() => parseNbsWorkbook(workbook(), metadata, pdf.replace('14.06', '15.00'), today)); assert.throws(() => parseNbsWorkbook(workbook(), { ...metadata, sourceUrl: 'https://evil.test/download/1' }, pdf, today)); });
test('bounded ZIP rejects path traversal, checksum corruption, oversized expansion, duplicate/extra documents', () => { assert.throws(() => readBoundedZip(zip({ '../evil': 'abc' }))); const valid = zip({ 'a': 'abc' }); assert.equal(readBoundedZip(valid).get('a').toString(), 'abc'); assert.throws(() => readBoundedZip(valid, { maxEntryBytes: 2 })); const bad = Buffer.from(valid); bad[31] ^= 128; assert.throws(() => readBoundedZip(bad)); assert.throws(() => readNbsZipDocuments(zip({ 'a.pdf': '%PDF-1.7', 'b.xlsx': 'bytes', 'extra.txt': 'x' }))); });

test('EIA numeric zero remains a dated observation while blank cells remain missing',()=>{const row=parseEiaBrent(eia([['2026 Nov-23 to Nov-27','91.20','0','','NA','W']]),today)[0];assert.equal(row.value,'0');assert.equal(row.observedOn,'2026-11-24');});

test('NBS validates the stated weight reference year, not an unrelated historical year',()=>{const metadata={sourceUrl:'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/download/33',referenceMonth:'2026-10',releasedOn:'2026-11-16'};assert.throws(()=>parseNbsWorkbook(workbook(),metadata,pdf.replace('expenditure weights 2023','expenditure weights 2024')+' Historical comparison: 2023.',today),/weight reference period/);});

test('a new unrecognized 364-day tenor cannot silently select an older auction',()=>{assert.throws(()=>parseCbnNtb([ntb({auctionDate:'November-20-2026',tenor:'364'}),ntb({auctionDate:'November-25-2026',tenor:'364-DAY'})],today),/unrecognized 364-day tenor/);});
