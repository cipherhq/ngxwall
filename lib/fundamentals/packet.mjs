import{createHash}from'node:crypto';
import{watDate}from'../market/validation.mjs';
import{PRIMARY_TARGETS}from'./manifest.mjs';
export const PACKET_VERSION='primary-fundamentals-packet-v1',PACKET_VERSION_V2='primary-fundamentals-packet-v2',CITATION_VERSION_V2='primary-citation-publication-v2';
export const CAP_METHOD='primary_marketcap_ttm_ordinary_v1',SHARES_METHOD='ttm_attributable_earnings_current_issued_shares_v1';
const S=10n**12n,LIMIT=10n**24n*S,HASH=/^[0-9a-f]{64}$/;
const fail=()=>{throw Error('Invalid primary financial packet');};
function obj(x,keys){if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join('|')!==[...keys].sort().join('|'))fail();return x;}
function text(x,max=300){if(typeof x!=='string'||!x.length||x.length>max||x.includes('\0'))fail();return x;}
export function canonicalJSON(value){
 const visit=x=>{if(x===null||typeof x==='boolean')return JSON.stringify(x);if(typeof x==='string'){if(x.includes('\0')||/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(x))fail();return JSON.stringify(x);}if(typeof x==='number'){if(!Number.isSafeInteger(x))fail();return String(x);}if(Array.isArray(x))return'['+x.map(visit).join(',')+']';if(x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype)return'{'+Object.keys(x).sort((a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b))).map(k=>visit(k)+':'+visit(x[k])).join(',')+'}';fail();};
 const result=visit(value);if(Buffer.byteLength(result)>4194304)fail();return result;
}
export const primaryDigest=value=>createHash('sha256').update(canonicalJSON(value)).digest('hex');
export function decimal(x){if(typeof x!=='string'||! /^-?(?:0|[1-9]\d{0,23})(?:\.\d{1,12})?$/.test(x))fail();const neg=x.startsWith('-'),[whole,frac='']=(neg?x.slice(1):x).split('.');const n=(BigInt(whole)*S+BigInt(frac.padEnd(12,'0')))*(neg?-1n:1n);if(n<=-LIMIT||n>=LIMIT)fail();return n;}
export function decimalString(n){const neg=n<0n;if(neg)n=-n;const f=String(n%S).padStart(12,'0').replace(/0+$/,'');return(neg?'-':'')+String(n/S)+(f?'.'+f:'');}
export function roundRatio(n,d){if(d<=0n)fail();const neg=n<0n;if(neg)n=-n;const v=n*100000000n,q=v/d,r=v%d,out=q+(r*2n>=d?1n:0n);if(out>=10n**32n)fail();return(neg&&out!==0n?'-':'')+String(out/100000000n)+'.'+String(out%100000000n).padStart(8,'0');}
export function boundedNumber(value,max){if(typeof value!=='string'||! /^(?:0|[1-9]\d*)\.\d{8}$/.test(value))return null;try{const v=decimal(value);if(v<0n||v>BigInt(max)*S)return null;const n=Number(value);return Number.isFinite(n)&&n.toFixed(8)===value?n:null;}catch{return null;}}
function day(x){if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x)||x.startsWith('0000-')||!Number.isFinite(Date.parse(x+'T00:00:00Z'))||new Date(x+'T00:00:00Z').toISOString().slice(0,10)!==x)fail();return x;}
function instant(x){if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString()!==x)fail();return x;}
const addDays=(d,n)=>new Date(Date.parse(day(d)+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
export function precedingYear(d){day(d);const[y,m,date]=d.split('-').map(Number),last=new Date(Date.UTC(y-1,m,0)).getUTCDate();return`${String(y-1).padStart(4,'0')}-${String(m).padStart(2,'0')}-${String(Math.min(date,last)).padStart(2,'0')}`;}
const units={NGN:S,NGN_thousands:1000n*S,NGN_millions:1000000n*S,kobo:S/100n};
function amount(f){obj(f,['raw','unit','ngn']);if(!Object.hasOwn(units,f.unit))fail();const n=decimal(f.raw)*units[f.unit];if(n%S||n/S!==decimal(f.ngn))fail();return decimal(f.ngn);}
/** UTC microseconds, without Date's millisecond truncation. Original v1
 * exact-instant parsing remains unchanged. v2 accepts lossless 1..6 fractions. */
export function preciseInstant(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{1,6}Z$/.test(value))fail();
 const base=value.slice(0,19),fraction=value.slice(20,-1),ms=Date.parse(base+'.000Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString()!==base+'.000Z'||base.startsWith('0000-'))fail();
 return BigInt(ms)*1000n+BigInt(fraction.padEnd(6,'0'));
}
export function validatePublicationCitation(c,reviewedAt,cutoff){
 obj(c,['target','sha256','page','table','column','publication','firstObservedAt']);
 const p=obj(c.publication,['precision','date','instant']),observed=preciseInstant(c.firstObservedAt),review=preciseInstant(reviewedAt),known=preciseInstant(cutoff);
 if(observed>review||review>known)fail();
 const observedDate=watDate(new Date(c.firstObservedAt)),cutoffDate=watDate(new Date(cutoff));
 if(p.precision==='unknown'){if(p.date!==null||p.instant!==null)fail();}
 else if(p.precision==='date'){if(p.instant!==null||day(p.date)>observedDate||p.date>cutoffDate)fail();}
 else if(p.precision==='instant'){if(p.date!==null||preciseInstant(p.instant)>observed||preciseInstant(p.instant)>known)fail();}
 else fail();
 return c;
}
function cites(items,cutoff,version=PACKET_VERSION,reviewedAt=cutoff){if(!Array.isArray(items)||items.length<1||items.length>40)fail();for(const c of items){if(version===PACKET_VERSION_V2)validatePublicationCitation(c,reviewedAt,cutoff);else{obj(c,['target','sha256','page','table','column','publishedAt']);if(instant(c.publishedAt)>cutoff)fail();}if(!PRIMARY_TARGETS.some(t=>t.id===c.target)||!HASH.test(c.sha256)||!Number.isInteger(c.page)||c.page<1||c.page>400)fail();text(c.table);text(c.column);}return items;}
function profit(f,cutoff,version=PACKET_VERSION,reviewedAt=cutoff){obj(f,['start','end','amount','citations']);if(day(f.start)>day(f.end))fail();cites(f.citations,cutoff,version,reviewedAt);return amount(f.amount);}
/** No caller supplied ratio: validate exact operands and derive rational values. */
export function evaluatePacket(p,now=new Date()){
 obj(p,['version','market','currency','symbol','entity','method','informationCutoff','reviewedAt','supersedes','quote','earnings','capital','dividends']);if(Buffer.byteLength(canonicalJSON(p))>131072)fail();
 if(![PACKET_VERSION,PACKET_VERSION_V2].includes(p.version)||p.market!=='NGX'||p.currency!=='NGN'||!['GTCO','ZENITHBANK'].includes(p.symbol)||![CAP_METHOD,SHARES_METHOD].includes(p.method)||(p.supersedes!==null&&!HASH.test(p.supersedes)))fail();text(p.entity);const checkIssuer=x=>{if(Array.isArray(x)){for(const v of x)checkIssuer(v);}else if(x&&typeof x==='object'){if(Object.hasOwn(x,'target')&&!PRIMARY_TARGETS.some(t=>t.id===x.target&&t.symbol===p.symbol))fail();for(const v of Object.values(x))checkIssuer(v);}};checkIssuer(p);const cutoff=instant(p.informationCutoff);if(instant(p.reviewedAt)>cutoff||Date.parse(cutoff)>now.getTime())fail();
 if(p.version===PACKET_VERSION_V2&&(p.method!==CAP_METHOD||p.dividends?.complete!==false||p.dividends?.noEligibleProof!==false||!Array.isArray(p.dividends?.events)||p.dividends.events.length))fail();
 const q=obj(p.quote,['date','close','sessionHash','rowSetHash','rowHash','sourceUrl','cap']);day(q.date);const close=decimal(q.close);if(close<=0n||q.date>watDate(new Date(cutoff))||![q.sessionHash,q.rowSetHash,q.rowHash].every(x=>HASH.test(x))||q.sourceUrl!==`https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${q.date.slice(8)}-${q.date.slice(5,7)}-${q.date.slice(0,4)}.pdf`)fail();
 const e=obj(p.earnings,['entity','scope','accounting','restatement','compatible','current','priorFY','comparative']);if(e.entity!==p.entity||e.scope!=='group_ordinary_attributable'||e.accounting!=='IFRS'||e.compatible!==true)fail();text(e.restatement);
 const current=profit(e.current,cutoff,p.version,p.reviewedAt),prior=profit(e.priorFY,cutoff,p.version,p.reviewedAt),comparative=profit(e.comparative,cutoff,p.version,p.reviewedAt);
 if(e.priorFY.end!==addDays(e.current.start,-1)||e.priorFY.start!==precedingYear(e.current.start)||e.comparative.start!==e.priorFY.start||e.comparative.end!==precedingYear(e.current.end)||e.current.end>q.date)fail();const ttmStart=addDays(e.comparative.end,1),ttmEnd=e.current.end,earnings=current+prior-comparative;if(earnings<=-LIMIT||earnings>=LIMIT)fail();
 const c=obj(p.capital,['from','through','entity','scope','singleOrdinaryClass','pariPassu','preferenceExcluded','floatSubsetExcluded','treasuryResolved','fungibilityResolved','issuedShares','sharesDate','continuityProven','citations']);if(day(c.from)>q.date||day(c.through)<q.date||c.entity!==p.entity||c.scope!=='whole_parent_ordinary'||['singleOrdinaryClass','pariPassu','preferenceExcluded','floatSubsetExcluded','treasuryResolved','fungibilityResolved'].some(k=>c[k]!==true))fail();cites(c.citations,cutoff,p.version,p.reviewedAt);const capitalDigest=primaryDigest(c);let numerator;
 if(p.method===CAP_METHOD){if(c.issuedShares!==null||c.sharesDate!==null||c.continuityProven!==false)fail();const m=obj(q.cap,['amount','granularity','page','table','column','approximate']);numerator=amount(m.amount);if(numerator<=0n||m.amount.unit!=='NGN_millions'||decimal(m.granularity)<=0n||decimal(m.amount.raw)%decimal(m.granularity)!==0n||!Number.isInteger(m.page)||m.page<1||m.page>60||m.approximate!==true)fail();text(m.table);text(m.column);}
 else{if(q.cap!==null||typeof c.issuedShares!=='string'||! /^[1-9]\d{0,23}$/.test(c.issuedShares)||BigInt(c.issuedShares)>=10n**24n||day(c.sharesDate)>q.date||typeof c.continuityProven!=='boolean'||(c.sharesDate!==q.date&&!c.continuityProven))fail();numerator=close*BigInt(c.issuedShares);}
 let pe=null,peReason=earnings<=0n?'nonpositive_earnings':null;
 if(earnings>0n){try{pe=roundRatio(numerator,earnings);}catch{peReason='ratio_out_of_range';}}
 const d=obj(p.dividends,['complete','reason','windowStart','windowEnd','noEligibleProof','inventory','events']);if(typeof d.complete!=='boolean'||typeof d.noEligibleProof!=='boolean'||day(d.windowStart)!==precedingYear(q.date)||day(d.windowEnd)!==q.date||!['incomplete_inventory','missing_ex_date','unapproved_or_unpaid','basis_unresolved','complete'].includes(d.reason)||!Array.isArray(d.events)||d.events.length>100)fail();if(d.complete){if(d.reason!=='complete')fail();cites(d.inventory,cutoff,p.version,p.reviewedAt);}else if(!Array.isArray(d.inventory)||d.inventory.length>40)fail();else if(d.inventory.length)cites(d.inventory,cutoff,p.version,p.reviewedAt);
 if(d.complete!==(d.reason==='complete')||(!d.complete&&d.noEligibleProof))fail();
 let cash=0n,yieldReason=d.complete?null:d.reason;const eventIds=new Set(),economicIds=new Set();
 for(const event of d.events){obj(event,['id','kind','status','exDate','approvedAt','paidAt','publishedAt','amount','normalization','capitalDigest','citations']);if(typeof event.id!=='string'||! /^[A-Za-z0-9_.:/-]{1,100}$/.test(event.id)||eventIds.has(event.id))fail();eventIds.add(event.id);if(!['ordinary_cash','scrip','capital_return','foreign_class'].includes(event.kind)||!['approved_paid','proposed','unknown'].includes(event.status)||instant(event.publishedAt)>cutoff)fail();cites(event.citations,cutoff,p.version,p.reviewedAt);for(const k of['approvedAt','paidAt'])if(event[k]!==null&&instant(event[k])>cutoff)fail();if(event.exDate!==null)day(event.exDate);const value=amount(event.amount);if(value<0n)fail();if(event.capitalDigest!==null&&!HASH.test(event.capitalDigest))fail();const normalization=obj(event.normalization,['numerator','denominator','citations']);for(const k of['numerator','denominator'])if(typeof normalization[k]!=='string'||! /^[1-9]\d{0,23}$/.test(normalization[k]))fail();cites(normalization.citations,cutoff,p.version,p.reviewedAt);
  if(event.kind!=='ordinary_cash'||event.status==='proposed')continue;
  if(event.exDate===null){yieldReason='missing_ex_date';continue;}if(event.exDate<=d.windowStart||event.exDate>d.windowEnd)continue;
  if(event.status!=='approved_paid'||event.approvedAt===null||event.paidAt===null){yieldReason='unapproved_or_unpaid';continue;}
  if(event.capitalDigest!==capitalDigest){yieldReason='basis_unresolved';continue;}
  const v=value*BigInt(normalization.numerator),den=BigInt(normalization.denominator);if(v%den!==0n){yieldReason='basis_unresolved';continue;}const economic=primaryDigest([event.kind,event.exDate,event.approvedAt,event.paidAt,event.capitalDigest,String(v/den)]);if(economicIds.has(economic))fail();economicIds.add(economic);cash+=v/den;if(cash>=LIMIT)fail();
 }
 if(yieldReason===null&&d.complete&&cash===0n&&!d.noEligibleProof)yieldReason='incomplete_inventory';if(d.noEligibleProof&&cash!==0n)fail();let dividendYield=null;
 if(yieldReason===null){try{dividendYield=roundRatio(cash*100n,close);}catch{yieldReason='ratio_out_of_range';}}
 const peActionable=earnings>0n&&numerator>0n&&numerator<=earnings*1000000n,yieldActionable=yieldReason===null&&cash*100n<=close*1000n;
 const peNumber=pe===null||!peActionable?null:boundedNumber(pe,1000000),yieldNumber=dividendYield===null||!yieldActionable?null:boundedNumber(dividendYield,1000),fresh=(Date.parse(watDate(now)+'T00:00:00Z')-Date.parse(ttmEnd+'T00:00:00Z'))<=180*86400000;
 const packetDigest=primaryDigest(p),identity={market:p.market,currency:p.currency,symbol:p.symbol,price_trade_date:q.date,price_session_hash:q.sessionHash,price_row_set_hash:q.rowSetHash,price_row_hash:q.rowHash,financial_period_start:ttmStart,financial_period_end:ttmEnd,capital_basis_digest:capitalDigest,capital_operand:p.method===CAP_METHOD?q.cap:c.issuedShares,accepted_packet_digest:packetDigest,method_version:p.method,information_cutoff:cutoff,...(p.version===PACKET_VERSION_V2?{packet_version:p.version}:{})};
 return{packetDigest,peActionable,yieldActionable,identity,identityDigest:primaryDigest(identity),capitalDigest,ttmStart,ttmEnd,earnings:decimalString(earnings),pe,peReason,dividendYield,yieldReason,peNumerator:String(numerator),peDenominator:String(earnings),yieldNumerator:String(cash*100n),yieldDenominator:String(close),complete:peNumber!==null&&peNumber>0&&yieldNumber!==null&&fresh,peNumber:peNumber!==null&&peNumber>0&&fresh?peNumber:null,yieldNumber:yieldNumber!==null&&fresh?yieldNumber:null};
}
