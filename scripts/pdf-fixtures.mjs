// Generated public regression data only; contains no provider documents.
export function syntheticPdf(){
 const lines=['Prices for Securities Traded as of 27/11/2026','Printed 27/11/2026 16:08:53.053','Price List (Equities)','October 2026 2024 = 100 weight reference period is 2023','Headline inflation year-on-year 12.34%'];
 const escape=text=>text.replaceAll('\\','\\\\').replaceAll('(','\\(').replaceAll(')','\\)');
 const stream='BT /F1 12 Tf 50 750 Td '+lines.map((line,i)=>(i?'0 -18 Td ':'')+`(${escape(line)}) Tj`).join(' ')+' ET';
 const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>','<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
 let pdf='%PDF-1.4\n';const offsets=[];
 objects.forEach((object,index)=>{offsets.push(Buffer.byteLength(pdf));pdf+=`${index+1} 0 obj\n${object}\nendobj\n`;});
 const xref=Buffer.byteLength(pdf);
 pdf+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`+offsets.map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('')+`trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
 return Buffer.from(pdf);
}
function crc32(buf){let crc=0xffffffff;for(const b of buf){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return(crc^0xffffffff)>>>0;}
function zip(entries){const local=[],central=[];let offset=0;for(const[name,input]of Object.entries(entries)){const n=Buffer.from(name),b=Buffer.from(input),h=Buffer.alloc(30),c=Buffer.alloc(46);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt32LE(crc32(b),14);h.writeUInt32LE(b.length,18);h.writeUInt32LE(b.length,22);h.writeUInt16LE(n.length,26);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc32(b),16);c.writeUInt32LE(b.length,20);c.writeUInt32LE(b.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);local.push(h,n,b);central.push(c,n);offset+=h.length+n.length+b.length;}const cd=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(entries).length,8);end.writeUInt16LE(Object.keys(entries).length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...local,cd,end]);}
export const syntheticNbsCatalog='<span class="resource-info">October 2026 CPI Report</span><a href="https://microdata.nigerianstat.gov.ng/index.php/catalog/154/download/9999">ZIP</a><td>Date</td><td>2026-11-16</td>';
export function syntheticNbsZip(pdf=syntheticPdf()){
 const xlsx=zip({'xl/workbook.xml':'<workbook><sheets><sheet name="Table1" r:id="r1"/></sheets></workbook>','xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>','xl/sharedStrings.xml':'<sst><si><t>Table 1 Composite Consumer Price Index (Base: 2024 = 100)</t></si><si><t>All Items Index</t></si><si><t>All Items less Farm Produce</t></si><si><t>Year-on change (%)</t></si><si><t>Weights</t></si><si><t>October</t></si></sst>','xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="C2" t="s"><v>1</v></c><c r="H2" t="s"><v>2</v></c></row><row r="3"><c r="F3" t="s"><v>3</v></c></row><row r="4"><c r="B4" t="s"><v>4</v></c></row><row r="8"><c r="A8"><v>2026</v></c><c r="B8" t="s"><v>5</v></c><c r="F8"><v>12.34</v></c></row></sheetData></worksheet>'});
 return zip({'synthetic-cpi.pdf':pdf,'synthetic-cpi.xlsx':xlsx});
}
