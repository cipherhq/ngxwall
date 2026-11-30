import {officialSummaryUrl} from './official-parser.mjs';

function decimal(value) {
 if(value===null)return null;
 if(typeof value!=='string' && typeof value!=='number')return undefined;
 if(typeof value==='number' && (!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER))return undefined;
 const text=String(value);
 if(!/^-?\d+(?:\.\d+)?$/.test(text))return undefined;
 const negative=text.startsWith('-'),unsigned=negative?text.slice(1):text;
 const [integer,fraction='']=unsigned.split('.');
 const whole=integer.replace(/^0+(?=\d)/,''),part=fraction.replace(/0+$/,'');
 const result=whole+(part?'.'+part:'');
 return negative && result!=='0'?'-'+result:result;
}
/** Establish complete equality, not row-count or cache presence evidence.
 * Both inputs must already come from bounded complete reads/full parsing. */
export function reconcileLegacyPrices(date,records,rows) {
 if(!Array.isArray(records)||records.length<1||records.length>2000||!Array.isArray(rows)||rows.length!==records.length)return false;
 const expected=new Map();
 for(const record of records) {
  if(!record || typeof record.symbol!=='string'||expected.has(record.symbol)||record.market!=='NGX'||record.currency!=='NGN'||record.tradeDate!==date)return false;
  expected.set(record.symbol,record);
 }
 const seen=new Set(),source=officialSummaryUrl(date);
 for(const row of rows) {
  if(!row || seen.has(row.symbol)||row.market!=='NGX'||row.currency!=='NGN'||row.trade_date!==date||row.source_url!==source)return false;
  seen.add(row.symbol);const record=expected.get(row.symbol);if(!record)return false;
  for(const [column,field] of [['close','close'],['open','open'],['high','high'],['low','low'],['volume','volume'],['change_pct','changePct'],['market_cap','marketCap']]) {
   const raw=decimal(row[column]),parsed=decimal(record[field]);
   if(raw===undefined||parsed===undefined||raw!==parsed)return false;
  }
 }
 return seen.size===expected.size;
}
