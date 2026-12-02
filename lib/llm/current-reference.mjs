import {companyReference}from'./reference.mjs';
export function freezeCurrentReference(value){
 const fail=code=>{const e=Error(code);e.code=code;throw e;};
 if(!value||typeof value!=='object'||!Array.isArray(value.instruments))fail('reference_unavailable');
 if(Object.keys(value).sort().join(',')!=='as_of,body_sha256,fingerprint,instruments,row_count,source_url'||!/^\d{4}-\d{2}-\d{2}$/.test(value.as_of)||!Number.isFinite(Date.parse(value.as_of+'T00:00:00Z'))||new Date(value.as_of+'T00:00:00Z').toISOString().slice(0,10)!==value.as_of||!/^[0-9a-f]{64}$/.test(value.body_sha256)||!/^[0-9a-f]{64}$/.test(value.fingerprint)||!Number.isInteger(value.row_count)||value.row_count<1||value.row_count>2000||value.instruments.length!==value.row_count)fail('reference_incomplete');
 const [y,m,d]=value.as_of.split('-');if(value.source_url!==`https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${d}-${m}-${y}.pdf`)fail('reference_incomplete');
 const instruments=value.instruments.map(r=>{if(!r||Object.keys(r).sort().join(',')!=='name,symbol')fail('reference_incomplete');return Object.freeze({symbol:r.symbol,name:r.name});});
 try{companyReference(instruments,undefined,{allowAmbiguousNames:true});}catch(e){fail(e.message.includes('Ambiguous')?'reference_ambiguous':'reference_incomplete');}
 return Object.freeze({...value,instruments:Object.freeze(instruments)});
}
