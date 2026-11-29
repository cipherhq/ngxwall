import {commonInterval,decimal,displayRatio,exactReturn,referenceValue,observedDrawdown} from './policy.mjs';
const money=minor=>{const a=decimal(minor);return displayRatio({n:a.n,d:a.d*100n},2);};
const labels={shared:'Shared AI',mine:'You'};
const definition='Observed genuine post-activation valuations. Common ₦1,000,000 dummy reference; USD reference is NGN reference divided by dated CBN NFEM NGN-per-USD. Returns exclude fictional deposits; no annualization. Observed drawdown uses recorded NGN points only and is not full-period drawdown when gaps exist.';
export function projectRace(source,scope){
 // SQL enforces identity; projection additionally never includes a private row in shared scope.
 const cutoff=Date.parse(source.asOf);
 // The current verified calendar governs eligibility after owner corrections;
 // immutable valuation history remains available when a session is reopened.
 const calendar=new Map(source.calendar.map(c=>[c.date,c.trading]));
 const accounts=source.accounts.filter(a=>a.scope==='shared'||scope==='mine').map(a=>({...a,points:a.points.filter(p=>{const close=Date.parse(p.date+'T15:00:00Z'),observed=Date.parse(p.observedAt);return calendar.get(p.date)===true&&Number.isFinite(close)&&Number.isFinite(observed)&&observed>=close&&observed>=Date.parse(a.openedAt)&&observed<=cutoff&&close<=cutoff;})}));
 const result={scope,unavailable:false,reasons:[],asOf:source.asOf,interval:null,rows:[],sinceInception:[],definition};
 const unavailableRows=reason=>{result.rows=[['shared','Shared AI'],...(scope==='mine'?[['mine','You']]:[]),['ngx_asi','NGX ASI · official price index'],['ng_tbill_364_net','364-day T-bill · net total-return index']].map(([id,label])=>({id,label,ngnReturn:null,usdReturn:null,ngnReference:null,usdReference:null,observedDrawdown:null,points:0,gaps:0,reasons:[reason]}));return result;};
 for(const a of accounts){const equity=a.snapshot.equityMinor;result.sinceInception.push({label:labels[a.scope],openedAt:a.openedAt,asOf:source.asOf,equity:equity===null?null:money(equity),openingEquity:money(a.openingMinor),returnPct:equity===null?null:exactReturn(a.openingMinor,equity)});}
 if(!accounts.length){result.reasons.push('Paper account has not been activated.');return unavailableRows(result.reasons.at(-1));}
 if(scope==='mine'&&!accounts.some(a=>a.scope==='mine')){result.reasons.push('Activate your approval account to begin a private comparison.');return unavailableRows(result.reasons.at(-1));}
 if(scope==='mine'&&!accounts.some(a=>a.scope==='shared')){result.reasons.push('The shared AI account has not been activated.');return unavailableRows(result.reasons.at(-1));}
 const interval=commonInterval(accounts);result.interval=interval;
 if(!interval){result.reasons.push('At least two distinct common genuine post-activation session valuations are required. Separate since-inception returns are not ranked.');return unavailableRows(result.reasons.at(-1));}
 const {start,end}=interval;
 const benchmark=(series,date)=>source.benchmarks.find(b=>b.series===series&&b.date===date);
 const startFx=benchmark('cbn_nfem',start),endFx=benchmark('cbn_nfem',end);
 const allDays=[];for(let date=start;date<=end;){allDays.push(date);date=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);}
 const calendarGaps=allDays.filter(d=>!calendar.has(d)).length;
 function makeRow(id,label,points){const eligible=points.filter(p=>calendar.get(p.date)===true),baseline=eligible.find(p=>p.date===start),ending=eligible.find(p=>p.date===end),path=eligible.filter(p=>p.date>=start&&p.date<=end).sort((a,b)=>a.date.localeCompare(b.date));const available=new Set(path.map(p=>p.date)),gaps=calendarGaps+allDays.filter(d=>calendar.get(d)===true&&!available.has(d)).length;const reasons=[];if(!baseline||!ending)reasons.push('Verified endpoint observations are missing at the fixed common account interval.');if(!startFx||!endFx)reasons.push('Dated CBN NFEM NGN-per-USD rates are missing at one or both fixed endpoints.');if(gaps)reasons.push(`${gaps} required session observations or calendar dates missing; drawdown covers observed points only.`);return {id,label,ngnReturn:baseline&&ending?exactReturn(baseline.value,ending.value):null,usdReturn:baseline&&ending&&startFx&&endFx?exactReturn(baseline.value,ending.value,startFx.value,endFx.value):null,ngnReference:baseline&&ending?referenceValue(baseline.value,ending.value):null,usdReference:baseline&&ending&&startFx&&endFx?referenceValue(baseline.value,ending.value,endFx.value):null,observedDrawdown:path.length>=2?observedDrawdown(path.map(p=>p.value)):null,points:path.length,gaps,reasons};}
 for(const a of accounts)result.rows.push(makeRow(a.scope,labels[a.scope],a.points.map(p=>({date:p.date,value:p.equityMinor}))));
 for(const [series,label]of [['ngx_asi','NGX ASI · official price index'],['ng_tbill_364_net','364-day T-bill · net total-return index']])result.rows.push(makeRow(series,label,source.benchmarks.filter(b=>b.series===series).map(b=>({date:b.date,value:b.value}))));
 return result;
}
