/** Validate only the constrained, auditable CSV interchange format. No formulas,
 * missing OHLC inference, or parsing of third-party data is permitted. */
export function parseRows(input) {
  if (typeof input !== 'string' || input.length > 2_000_000 || input.includes('\0')) throw new Error('Invalid CSV');
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else field += c;
    } else if (c === '"' && field === '' && !closed) quoted = true;
    else if (c === ',' || c === '\n' || c === '\r') {
      row.push(field); field = ''; closed = false;
      if (c !== ',') { if (c === '\r' && input[i+1] === '\n') i++; if (row.some(Boolean)) rows.push(row); row = []; }
    } else {
      if (closed || c === '"') throw new Error('Malformed CSV');
      field += c;
    }
  }
  if (quoted) throw new Error('Malformed CSV');
  if (field || row.length) { row.push(field); rows.push(row); }
  if (rows.length > 5001) throw new Error('Too many rows');
  return rows;
}
const required = ['symbol','name','sector','market','currency','trade_date','close','open','high','low','volume','change_pct','market_cap'];
function numeric(value, {integer = false, signed = false, zero = false} = {}) {
  if (value === '') return null;
  if (!new RegExp(signed ? '^-?\\d+(?:\\.\\d{1,4})?$' : '^\\d+(?:\\.\\d{1,4})?$').test(value)) throw new Error('Invalid number');
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER || (!signed && (zero ? n < 0 : n <= 0)) || (integer && !Number.isSafeInteger(n))) throw new Error('Invalid number');
  return n;
}
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === value;
}
export function parseMarketCsv(input) {
  const rows = parseRows(input); if (!rows.length || rows[0].join(',') !== required.join(',')) throw new Error('Invalid CSV header');
  const seen = new Set();
  return rows.slice(1).map(row => {
    if (row.length !== required.length) throw new Error('Invalid CSV row');
    const [symbol,name,sector,market,currency,tradeDate,closeRaw,openRaw,highRaw,lowRaw,volumeRaw,changeRaw,capRaw] = row.map(v=>v.trim());
    if (!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(symbol) || !name || name.length > 160 || sector.length > 100 || market !== 'NGX' || currency !== 'NGN' || !validDate(tradeDate)) throw new Error('Invalid instrument or date');
    const close = numeric(closeRaw), open = numeric(openRaw), high = numeric(highRaw), low = numeric(lowRaw), volume = numeric(volumeRaw,{integer:true,zero:true}), changePct = numeric(changeRaw,{signed:true}), marketCap = numeric(capRaw,{zero:true});
    if (close === null || (low !== null && high !== null && low > high) || (low !== null && (close < low || (open !== null && open < low))) || (high !== null && (close > high || (open !== null && open > high)))) throw new Error('Inconsistent prices');
    const key = `${market}:${symbol}:${tradeDate}`; if (seen.has(key)) throw new Error('Duplicate price'); seen.add(key);
    return {symbol,name,sector:sector || null,market,currency,tradeDate,close,open,high,low,volume,changePct,marketCap};
  });
}
/** A prior close is usable only until the next verified session becomes due.
 * The instant is explicit so all consumers apply the same 16:00 WAT rule. */
export function isStale(tradeDate, today, calendar, asOf) {
  if (!validDate(tradeDate) || !validDate(today) || tradeDate > today || !Array.isArray(calendar)) return true;
  let now;try { now=new Date(Date.prototype.getTime.call(asOf)); } catch { return true; }
  if (!Number.isFinite(now.getTime()) || watDate(now)!==today) return true;
  const byDate = new Map();
  for (const row of calendar) {
    if (!row || !validDate(row.calendar_date) || typeof row.is_trading_day!=='boolean' || byDate.has(row.calendar_date)) return true;
    byDate.set(row.calendar_date,row.is_trading_day);
  }
  if (byDate.get(tradeDate)!==true || !isEodDateReady(tradeDate,now)) return true;
  const cursor = new Date(`${tradeDate}T00:00:00Z`), end = new Date(`${today}T00:00:00Z`);
  if (end.getTime() - cursor.getTime() > 32 * 86400000) return true;
  for (cursor.setUTCDate(cursor.getUTCDate()+1); cursor <= end; cursor.setUTCDate(cursor.getUTCDate()+1)) {
    const date = cursor.toISOString().slice(0,10), flag = byDate.get(date);
    if (typeof flag !== 'boolean') return true;
    if (flag && (date<today || isEodDateReady(today,now))) return true;
  }
  return false;
}
export function watDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const value = k => parts.find(p=>p.type===k)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}
/** Average volume of 20 prior verified trading sessions, never an estimate. */
export function averagePriorVolume20(tradeDate, calendar, rows) {
  if (!validDate(tradeDate) || !Array.isArray(calendar) || !Array.isArray(rows)) return null;
  const days = new Map(calendar.map(x=>[x.calendar_date,x.is_trading_day]));
  const volume = new Map(rows.map(x=>[x.trade_date,x.volume]));
  const cursor = new Date(`${tradeDate}T00:00:00Z`);
  let count = 0, total = 0;
  for (let day=0; day<32 && count<20; day++) {
    cursor.setUTCDate(cursor.getUTCDate()-1);
    const date=cursor.toISOString().slice(0,10), trading=days.get(date);
    if (typeof trading !== 'boolean') return null;
    if (trading) {
      const raw=volume.get(date), value=raw === null || raw === undefined ? NaN : Number(raw);
      if (!Number.isSafeInteger(value) || value < 0 || total + value > Number.MAX_SAFE_INTEGER) return null;
      total += value; count++;
    }
  }
  return count === 20 ? total / 20 : null;
}
/** Percent change from the close exactly 20 verified trading sessions earlier. */
export function momentumPrior20(tradeDate,current,calendar,rows) {
  if (!validDate(tradeDate) || typeof current !== 'number' || !Number.isFinite(current) || current<=0 || !Array.isArray(calendar) || !Array.isArray(rows)) return null;
  const days=new Map(calendar.map(x=>[x.calendar_date,x.is_trading_day])); const prices=new Map(rows.map(x=>[x.trade_date,x.close]));
  const cursor=new Date(`${tradeDate}T00:00:00Z`); let count=0;
  for(let day=0;day<32;day++) {
    cursor.setUTCDate(cursor.getUTCDate()-1); const date=cursor.toISOString().slice(0,10), trading=days.get(date);
    if(typeof trading!=='boolean') return null;
    if(trading && ++count===20) { const prior=Number(prices.get(date)); return Number.isFinite(prior)&&prior>0 ? (current/prior-1)*100 : null; }
  }
  return null;
}

/** Reject future-dated and pre-close same-day imports. NGX close is 16:00 WAT. */
export function isEodDateReady(date, now = new Date()) {
 if (!validDate(date) || !(now instanceof Date) || !Number.isFinite(now.getTime())) return false;
 const today=watDate(now); if(date>today)return false;if(date<today)return true;
 const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',hour:'2-digit',hourCycle:'h23'}).format(now);
 return Number(p)>=16;
}
