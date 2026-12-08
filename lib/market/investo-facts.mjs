// Historical provider observations only. Never infer yield from one dividend.
export function selectFacts(rows, now) {
  if (!Array.isArray(rows) || rows.length > 250) return null;
  const candidates = [];
  for (const r of rows) {
    if (!r || !['ngx_filing','proshare'].includes(r.source) ||
        typeof r.period_label !== 'string' || !/^[A-Za-z0-9 /-]{3,24}$/.test(r.period_label) ||
        !Number.isInteger(r.fiscal_year) || r.fiscal_year < 2000 || r.fiscal_year > now.getUTCFullYear()) continue;
    const date = r.filing_date || r.fetched_at;
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d(?:T|$)/.test(date) ||
        !Number.isFinite(Date.parse(date)) || Date.parse(date)>now.getTime()) continue;
    const metric = v=>Number.isFinite(v) && Math.abs(v)<=Number.MAX_SAFE_INTEGER ? v : null;
    const eps=metric(r.eps), pe=metric(r.pe_ratio), book=metric(r.book_value_per_share);
    if (eps===null && book===null && !(pe>0)) continue;
    candidates.push({period:r.period_label,year:r.fiscal_year,source:r.source==='ngx_filing'?'NGX filing':'Proshare',
      date:date.slice(0,10),kind:r.filing_date?'Filed':'Retrieved',eps,pe:pe>0?pe:null,book});
  }
  const latest=candidates.sort((a,b)=>b.year-a.year || b.date.localeCompare(a.date))[0];
  if(!latest)return null;
  const periodKey=r=>r.period.toUpperCase().replace(String(r.year),'').replace(/[ /-]/g,'');
  const key=periodKey(latest);
  const prior=candidates.find(r=>r.year===latest.year-1&&r.source===latest.source&&periodKey(r)===key);
  if(/^(FY|Q[1-4]|H[12]|9M|12M)$/.test(key)&&latest.eps!==null&&prior?.eps>0){
    const growth=100*(latest.eps/prior.eps-1);
    if(Number.isFinite(growth))return {...latest,growth};
  }
  return {...latest,growth:undefined};
}

// Provider-computed percentages use a separate timestamp and provenance.
export function vendorRatios(body,symbol,now){
 const v=body?.vendor_metrics;
 if(body?.meta?.symbol!==symbol||v?.source!=='ngx_pulse'||v.source_type!=='vendor_computed')return null;
 const date=v.vendor_updated_at;
 if(typeof date!=='string'||!/^\d{4}-\d\d-\d\dT/.test(date)||!Number.isFinite(Date.parse(date))||
    Date.parse(date)>now.getTime()||now.getTime()-Date.parse(date)>90*86400000)return null;
 const valid=x=>Number.isFinite(x)&&Math.abs(x)<=Number.MAX_SAFE_INTEGER;
 const roe=valid(v.roe)?v.roe:null;
 const yieldPct=valid(v.dividend_yield)&&v.dividend_yield>=0?v.dividend_yield:null;
 const pe=valid(v.pe_ratio)&&v.pe_ratio>0?v.pe_ratio:null;
 return roe===null&&yieldPct===null&&pe===null?null:{roe,yieldPct,pe,date:date.slice(0,10)};
}
