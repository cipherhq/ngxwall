import {watDate} from '../market/validation.mjs';
/** Stored primary evidence is an additional provenance path. Rounded values
 * never recreate eligibility: exact rational guards are persisted by SQL. */
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const day=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
function ratio(value,max,positive){if(typeof value!=='string'||!/^\d{1,24}\.\d{8}$/.test(value))return null;const n=Number(value);return Number.isFinite(n)&&n>=0&&(!positive||n>0)&&n<=max&&n.toFixed(8)===value?n:null;}
export function projectPrimaryFundamental(stock,rows,now=new Date()){
 if(!stock||stock.market!=='NGX'||stock.currency!=='NGN'||!Array.isArray(rows))return null;
 const selected=rows.filter(r=>r?.symbol===stock.symbol);if(selected.length!==1)return null;const r=selected[0];
 if(r.status!=='accepted'||r.provenance!=='agent_primary_review'||!hash(r.identityDigest)||!hash(r.packetDigest)||!hash(r.sessionHash)||!hash(r.rowHash)||!hash(r.rowSetHash)||!day(r.priceDate)||!day(r.ttmStart)||!day(r.ttmEnd)||!['primary_marketcap_ttm_ordinary_v1','ttm_attributable_earnings_current_issued_shares_v1'].includes(r.method))return null;
 let publications;
 if(r.packetVersion==='primary-fundamentals-packet-v2'){
  const keys=(value,names)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join('|')===[...names].sort().join('|');
  const exactTime=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,6}Z$/.test(value)&&Number.isFinite(Date.parse(value));
  if(r.method!=='primary_marketcap_ttm_ordinary_v1'||r.dividendYield!==null||r.yieldActionable!==false||r.citationVersion!=='primary-citation-publication-v2'||!Array.isArray(r.publications)||!r.publications.length||r.publications.length>200)return null;
  if(!r.publications.every(c=>{
   if(!keys(c,['target','sha256','page','table','column','publication','firstObservedAt'])||!['C-G1','C-G2','C-G3','C-G4','C-Z1','C-Z2','C-Z3'].includes(c.target)||!hash(c.sha256)||!Number.isInteger(c.page)||c.page<1||c.page>400||!['table','column'].every(k=>typeof c[k]==='string'&&c[k].length>0&&c[k].length<=300)||!exactTime(c.firstObservedAt)||!keys(c.publication,['precision','date','instant']))return false;
   const p=c.publication;return p.precision==='unknown'?p.date===null&&p.instant===null:p.precision==='date'?day(p.date)&&p.instant===null:p.precision==='instant'?p.date===null&&exactTime(p.instant):false;
  }))return null;
  publications=r.publications;
 }
 const current=r.currentQuote===true&&r.freshEarnings===true&&!stock.stale&&r.priceDate===stock.tradeDate&&typeof r.close==='string'&&Number(r.close)===stock.price&&Date.parse(r.ttmEnd+'T00:00:00Z')<=Date.parse(r.priceDate+'T00:00:00Z')&&Date.parse(watDate(now)+'T00:00:00Z')-Date.parse(r.ttmEnd+'T00:00:00Z')<=180*86400000;
 const pe=current&&r.peActionable===true?ratio(r.pe,1000000,true):null,yieldValue=current&&r.yieldActionable===true?ratio(r.dividendYield,1000,false):null;
 let sourceUrl=null;try{const u=new URL(r.sourceUrl);if(u.protocol==='https:'&&u.hostname==='doclib.ngxgroup.com'&&!u.search&&!u.hash&&!u.username&&!u.password&&u.pathname.startsWith('/DownloadsContent/'))sourceUrl=u.href;}catch{}
 if(!sourceUrl||!['informationCutoff','reviewedAt','acceptedAt'].every(k=>typeof r[k]==='string'&&Number.isFinite(Date.parse(r[k]))&&Date.parse(r[k])<=now.getTime()))return null;
 return{...(publications?{packetVersion:r.packetVersion,publications}:{}),provenance:'agent_primary_review',identityDigest:r.identityDigest,packetDigest:r.packetDigest,method:r.method,pe,dividendYield:yieldValue,complete:pe!==null&&yieldValue!==null,current,priceDate:r.priceDate,ttmStart:r.ttmStart,ttmEnd:r.ttmEnd,peReason:pe!==null?null:current?(r.peReason??'valuation_out_of_bounds'):'quote_or_earnings_unavailable',yieldReason:yieldValue!==null?null:(r.yieldReason??'dividend_inventory_unavailable'),sourceCap:r.sourceCap??null,sourceUrl,informationCutoff:r.informationCutoff,reviewedAt:r.reviewedAt,acceptedAt:r.acceptedAt};
}
