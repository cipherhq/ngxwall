export const SERIES=Object.freeze([
 {id:'ngx_asi_price',source:'ngx',name:'NGX ASI',publisher:'NGX',sourceUrl:'https://doclib.ngxgroup.com/',unit:'index points',convention:'All-Share price-index close',digits:2,kind:'daily'},
 {id:'ngx_30_price',source:'ngx',name:'NGX 30',publisher:'NGX',sourceUrl:'https://doclib.ngxgroup.com/',unit:'index points',convention:'NGX 30 price-index close',digits:2,kind:'daily'},
 {id:'cbn_nfem_weighted_ngn_per_usd',source:'nfem',name:'USD / NGN',publisher:'CBN',sourceUrl:'https://www.cbn.gov.ng/api/GetAllNFEM_Rates',unit:'NGN per USD',convention:'NFEM volume-weighted official rate',digits:4,kind:'daily'},
 {id:'cbn_ntb_364_issue_pct',source:'ntb',name:'364-day T-bill',publisher:'CBN',sourceUrl:'https://www.cbn.gov.ng/api/GetAllSecuritiesNTB',unit:'%',convention:'Primary-market 364-day Issue/stop discount rate; not net total return',digits:2,kind:'auction'},
 {id:'nbs_headline_yoy_base2024',source:'nbs',name:'Inflation YoY',publisher:'NBS',sourceUrl:'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials',unit:'%',convention:'National headline All Items CPI year-on-year; base 2024=100, weights 2023',digits:2,kind:'monthly'},
 {id:'eia_brent_spot_fob_usd_bbl',source:'eia',name:'Brent',publisher:'EIA',sourceUrl:'https://www.eia.gov/dnav/pet/hist/RBRTEd.htm',unit:'USD / barrel',convention:'Europe Brent Spot Price FOB; daily observations with publication lag',digits:2,kind:'brent'},
]);
/** Evaluate only completed expected NGX sessions with complete calendar proof. */
export function dailyFreshness(observedOn,calendar,now){
 const shifted=new Date(now.getTime()+3600000),today=shifted.toISOString().slice(0,10),closed=shifted.getUTCHours()>=16;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(observedOn)||observedOn>today)return 'Freshness unavailable';
 const dates=new Map(calendar.map(x=>[x.calendar_date,x.is_trading_day]));let count=0;
 const start=Date.parse(observedOn+'T00:00:00Z'),end=Date.parse(today+'T00:00:00Z');
 if(!Number.isFinite(start)||end-start>370*86400000)return 'Freshness unavailable';
 for(let day=start+86400000;day<=end;day+=86400000){const date=new Date(day).toISOString().slice(0,10);if(date===today&&!closed)continue;const trading=dates.get(date);if(typeof trading!=='boolean')return 'Freshness unavailable';if(trading)count++;}
 return count>1?'Stale':'Latest published';
}
export function buildStrip(observations,sources,calendar,now=new Date(),unavailable=false){
 return SERIES.map(def=>{
 const observation=observations.find(o=>o.series===def.id),source=sources.find(s=>s.id===def.source);
 const states=[];
 if(unavailable)states.push('Status unavailable');
 if(source?.error_category)states.push('Update failed');
 if(source?.stopped)states.push('Collection stopped');
 if(!observation)return{...def,observation:null,value:'Unavailable',states,reason:unavailable?'Official data is temporarily unavailable.':source?.error_category?'The official source check failed.':source?.stopped?'Automated collection is stopped.':!source?.enabled?'Official source collection has not been activated.':'No verified official observation has been published yet.',lastChecked:source?.last_success_at??null};
 if(def.kind==='daily')states.push(dailyFreshness(observation.observed_on,calendar,now));
 else if(def.kind==='auction')states.push('Latest auction');
 else if(def.kind==='monthly')states.push('Latest release');
 else{
  // EIA publishes dates in its Eastern calendar. With no series release
  // hour asserted, require a check after the entire published due date.
  const day=value=>{const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(value);return ['year','month','day'].map(k=>parts.find(p=>p.type===k)?.value).join('-');};
  const today=day(now),checkedAt=source?.last_success_at?Date.parse(source.last_success_at):NaN;
  const checked=Number.isFinite(checkedAt)&&checkedAt<=now.getTime()?day(new Date(checkedAt)):null;
  states.push(observation.next_release_on&&observation.next_release_on<today&&checked&&checked>observation.next_release_on?'Release overdue':'Latest published');
 }
 const number=Number(observation.value);
 const value=Number.isFinite(number)?new Intl.NumberFormat('en-US',{minimumFractionDigits:def.digits,maximumFractionDigits:def.digits}).format(number)+(def.unit==='%'?'%':def.kind==='brent'?' USD':''):'Unavailable';
 return {...def,observation,value,states,reason:null,lastChecked:source?.last_success_at??null};
 });
}
