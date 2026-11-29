import {parseRows} from './validation.mjs';
function rows(csv, header) {
 const parsed=parseRows(csv);
 if (parsed.length<2 || parsed[0].join(',')!==header || parsed.length>2001) throw Error('Invalid setup CSV');
 return parsed.slice(1).map(row=>row.map(x=>x.trim()));
}
export function parseInstrumentSetup(csv) {
 const names=new Set(), symbols=new Set();
 return rows(csv,'symbol,name,sector').map(r=>{
  const [symbol,name,sector]=r;
  if(r.length!==3 || !/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol) || !name || name.length>160 || sector.length>100 || names.has(name) || symbols.has(symbol)) throw Error('Invalid or duplicate mapping');
  names.add(name);symbols.add(symbol);return {symbol,name,sector:sector||null};
 });
}
export function parseCalendarSetup(csv) {
 const dates=new Set();
 return rows(csv,'date,is_trading_day').map(r=>{
  const [date,flag]=r;
  const d=new Date(`${date}T00:00:00Z`);
  if(r.length!==2 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==date || !['true','false'].includes(flag) || dates.has(date)) throw Error('Invalid or duplicate calendar date');
  dates.add(date);return {date,isTradingDay:flag==='true'};
 });
}
