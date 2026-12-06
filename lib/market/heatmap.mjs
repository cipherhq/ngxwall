import{isStale,isEodDateReady,watDate}from'./validation.mjs';
const MAX=Number.MAX_SAFE_INTEGER;
const sectors=new Set(['Banking','Telecom','Oil & gas','Industrial goods','Consumer goods','Agriculture','Insurance','Financial services','Healthcare','Real estate']);
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T00:00:00Z'))&&new Date(x+'T00:00:00Z').toISOString().slice(0,10)===x;
const scalar=x=>x===null||x===undefined||x===''||!['number','string'].includes(typeof x)?null:Number.isFinite(Number(x))&&Math.abs(Number(x))<=MAX?Number(x):null;
const closeLabel=d=>date(d)?'Close, '+new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'Africa/Lagos'}).format(new Date(d+'T12:00:00Z')):'Price unavailable · Last known date unavailable';
const url=d=>'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'+d.slice(8,10)+'-'+d.slice(5,7)+'-'+d.slice(0,4)+'.pdf';
export const unavailableHeatmap=(backendError=false)=>({verified:false,backendError,session:null,current:[],coverage:[]});
/** Validate the complete read DTO before exposing any weighted current values. */
export function decodeHeatmapSnapshot(raw,asOf){
 if(!record(raw)||!date(raw.today)||!Array.isArray(raw.coverage)||raw.coverage.length>2000||!Array.isArray(raw.calendar)||raw.calendar.length>33)return unavailableHeatmap();
 let instant;try{instant=new Date(Date.prototype.getTime.call(asOf));}catch{return unavailableHeatmap();}
 if(!Number.isFinite(instant.getTime())||watDate(instant)!==raw.today)return unavailableHeatmap();
 const calendar=[],days=new Set();for(const x of raw.calendar){if(!record(x)||!date(x.calendar_date)||x.calendar_date>raw.today||typeof x.is_trading_day!=='boolean'||days.has(x.calendar_date))return unavailableHeatmap();days.add(x.calendar_date);calendar.push(x);}
 const seen=new Set();
 const row=(x,current=false)=>{
  if(!record(x)||x.market!=='NGX'||x.currency!=='NGN'||typeof x.symbol!=='string'||!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(x.symbol)||typeof x.name!=='string'||!x.name.length||x.name.length>300||seen.has(x.symbol))return null;
  if(current&&!date(x.trade_date))return null;if(x.trade_date!==null&&(!date(x.trade_date)||!isEodDateReady(x.trade_date,instant)))return null;
  seen.add(x.symbol);const p=scalar(x.close),tradeDate=x.trade_date;
  return{symbol:x.symbol,name:x.name,tradeDate,price:p!==null&&p>0?p:null,marketCap:scalar(x.market_cap),changePct:scalar(x.change_pct),sector:null,stale:!tradeDate||isStale(tradeDate,raw.today,calendar,asOf),asOfLabel:closeLabel(tradeDate)};
 };
 const coverage=[];for(const x of raw.coverage){const r=row(x);if(!r)return unavailableHeatmap();coverage.push(r);}
 const fallback=()=>({...unavailableHeatmap(),coverage});
 if(raw.verified!==true)return fallback();
 const s=raw.session;
 if(!record(s)||!date(s.as_of)||s.as_of>raw.today||s.source_url!==url(s.as_of)||typeof s.body_sha256!=='string'||!(/^[0-9a-f]{64}$/).test(s.body_sha256)||!Number.isInteger(s.row_count)||s.row_count<1||s.row_count>2000||!Array.isArray(s.instruments)||s.instruments.length!==s.row_count||!Array.isArray(raw.current)||raw.current.length!==s.row_count)return fallback();
 const identities=new Map();for(const i of s.instruments){if(!record(i)||typeof i.symbol!=='string'||typeof i.name!=='string'||identities.has(i.symbol))return fallback();identities.set(i.symbol,i.name);}
 const current=[];for(const x of raw.current){const r=row(x,true);if(!r||r.tradeDate!==s.as_of||r.price===null||identities.get(r.symbol)!==r.name)return fallback();
  const e=x.sector_evidence;
  if(sectors.has(x.sector)&&record(e)&&e.date===s.as_of&&e.url===s.source_url&&e.sha===s.body_sha256&&e.version==='ngx-official-sections-v1')r.sector=x.sector;
  current.push(r);
 }
 if(current.length!==identities.size)return fallback();
 return{verified:true,backendError:false,session:{date:s.as_of,sourceUrl:s.source_url,sha:s.body_sha256,count:s.row_count},current,coverage};
}
/** Scalar caps, complete group sums and the final denominator are bounded by
 * MAX_SAFE_INTEGER NGN major units. Change is a bounded percentage-point scalar.
 * Normalized products compute the unchanged sum(cap*change)/sum(cap) formula
 * without allowing an overflowing intermediate numerator into rendering. */
export function sectorHeatmap(state){
 const groups=new Map(),excluded=[...state.coverage];
 for(const r of state.current){if(!state.verified){excluded.push(r);continue;}if(r.stale||r.tradeDate!==state.session?.date||r.price===null){excluded.push(r);continue;}const key=r.sector||'Unclassified';groups.set(key,[...(groups.get(key)??[]),r]);}
 const entries=[...groups].map(([sector,rows])=>{
  let cap=0;for(const r of rows){if(r.stale||r.tradeDate!==state.session?.date||r.price===null||r.marketCap===null||!Number.isFinite(r.marketCap)||r.marketCap<=0||r.marketCap>MAX||cap+r.marketCap>MAX){cap=null;break;}cap+=r.marketCap;}
  let change=null;if(cap!==null&&sector!=='Unclassified'&&rows.every(r=>r.changePct!==null&&Number.isFinite(r.changePct)&&Math.abs(r.changePct)<=MAX)){
   const value=rows.reduce((sum,r)=>sum+(r.marketCap/cap)*r.changePct,0);if(Number.isFinite(value)&&Math.abs(value)<=MAX)change=value;
  }
  return{sector,rows,cap,change,reason:cap===null?'Market-cap coverage incomplete':change===null?'Change unavailable':null};
 }).sort((a,b)=>(b.cap??0)-(a.cap??0)||a.sector.localeCompare(b.sector));
 let weighted=entries.filter(e=>e.cap!==null),unweighted=entries.filter(e=>e.cap===null),totalCap=weighted.reduce((sum,e)=>sum+e.cap,0);
 if(!Number.isFinite(totalCap)||totalCap<=0||totalCap>MAX){unweighted=entries.map(e=>({...e,cap:null,change:null,reason:'Supported market-cap total unavailable'}));weighted=[];totalCap=null;}
 const partition=(rows,x,y,w,h)=>{
  if(rows.length===1){rows[0].box={left:x+'%',top:y+'%',width:w+'%',height:h+'%'};return;}
  const sum=rows.reduce((n,e)=>n+e.cap,0);let split=1,first=rows[0].cap;
  while(split<rows.length-1&&Math.abs(first+rows[split].cap-sum/2)<Math.abs(first-sum/2)){first+=rows[split].cap;split++;}
  const ratio=first/sum;
  if(w*2>=h){partition(rows.slice(0,split),x,y,w*ratio,h);partition(rows.slice(split),x+w*ratio,y,w*(1-ratio),h);}
  else{partition(rows.slice(0,split),x,y,w,h*ratio);partition(rows.slice(split),x,y+h*ratio,w,h*(1-ratio));}
 };
 if(weighted.length)partition(weighted,0,0,100,100);
 return{weighted,unweighted,excluded,currentCount:state.session?.count??0,weightedCount:weighted.reduce((n,e)=>n+e.rows.length,0),partial:unweighted.length>0||excluded.some(r=>state.current.includes(r)),totalCap,unavailable:!state.verified||!weighted.length};
}
