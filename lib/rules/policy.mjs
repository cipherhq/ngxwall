export const DEFAULT_RULES=Object.freeze({coreAllocation:60,satelliteAllocation:30,cashAllocation:10,maxCorePosition:15,maxSatellitePosition:6,maxSector:30,riskPerTrade:1,maxDailyValue:10,stopPct:10,target1Pct:15,target2Pct:30,trailingPct:10,timeStopWeeks:8,halfRiskDrawdown:10,haltDrawdown:15,maxApprovalProposals:5,maxAutoTrades:3,pauseNewTrades:false});
export const RULE_FIELDS=Object.freeze(Object.keys(DEFAULT_RULES));
const integerFields=new Set(['timeStopWeeks','maxApprovalProposals','maxAutoTrades']);
export function validateRules(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).length!==RULE_FIELDS.length||Object.keys(input).some(k=>!RULE_FIELDS.includes(k)))throw Error('Invalid rule fields');
 const rules={};
 for(const key of RULE_FIELDS){const n=input[key];if(key==='pauseNewTrades'){if(typeof n!=='boolean')throw Error('Invalid pause');rules[key]=n;continue;}if(typeof n!=='number'||!Number.isFinite(n)||n<0||n>100||Number(n.toFixed(2))!==n||integerFields.has(key)&&!Number.isInteger(n))throw Error('Invalid rule value');rules[key]=n;}
 const r=rules;
 if(Math.round(r.coreAllocation*100)+Math.round(r.satelliteAllocation*100)+Math.round(r.cashAllocation*100)!==10000||r.coreAllocation<=0||r.satelliteAllocation<=0||r.maxCorePosition<=0||r.maxSatellitePosition<=0||r.maxCorePosition<r.maxSatellitePosition||r.maxCorePosition>r.coreAllocation||r.maxSatellitePosition>r.satelliteAllocation||r.maxSector<r.maxCorePosition||r.maxSector>100||r.riskPerTrade<=0||r.riskPerTrade>10||r.maxDailyValue<=0||r.stopPct<8||r.stopPct>10||r.target1Pct<=0||r.target2Pct<=r.target1Pct||r.trailingPct<=0||r.timeStopWeeks<1||r.timeStopWeeks>52||r.halfRiskDrawdown<=0||r.haltDrawdown<=r.halfRiskDrawdown||r.haltDrawdown>=100||r.maxApprovalProposals<1||r.maxAutoTrades<1)throw Error('Inconsistent rule limits');
 return r;
}
export function parseRulesForm(form){
 const values={};for(const [key,value]of form.entries()){if(key==='scope'||key==='revision'||key.startsWith('$ACTION_'))continue;if(!RULE_FIELDS.includes(key)||key in values||typeof value!=='string'||value.length>12)throw Error('Invalid rule fields');if(key==='pauseNewTrades'){if(value!=='true'&&value!=='false')throw Error('Invalid pause');values[key]=value==='true';}else{if(!/^\d{1,3}(?:\.\d{1,2})?$/.test(value))throw Error('Invalid rule number');values[key]=Number(value);}}
 return validateRules(values);
}
export function safeSourceUrl(value){if(typeof value!=='string'||value.length>2048||/[\u0000-\u0020\u007f<>"'\\]/.test(value))throw Error('Invalid source URL');let url;try{url=new URL(value);}catch{throw Error('Invalid source URL');}if(url.protocol!=='https:'||url.username||url.password||!url.hostname.includes('.')||url.hash)throw Error('Invalid source URL');return url.href;}
export function parseFundamental(form,today){
 const allowed=['symbol','pe','dividendYield','asOf','sourceUrl','asserted'];const v={};for(const[k,x]of form.entries()){if(k.startsWith('$ACTION_'))continue;if(!allowed.includes(k)||k in v||typeof x!=='string'||x.length>2048)throw Error('Invalid fundamentals');v[k]=x;}
 if(!/^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(v.symbol??'')||v.asserted!=='yes'||!/^\d{4}-\d{2}-\d{2}$/.test(v.asOf??'')||new Date(v.asOf+'T00:00:00Z').toISOString().slice(0,10)!==v.asOf||v.asOf>today)throw Error('Invalid fundamentals date or assertion');
 const n=(s,zero)=>{if(!/^\d{1,6}(?:\.\d{1,4})?$/.test(s??''))throw Error('Invalid fundamental number');const x=Number(s);if(!Number.isFinite(x)||(zero?x<0:x<=0)||x>100000)throw Error('Invalid fundamental number');return x;};return {symbol:v.symbol,pe:n(v.pe,false),dividendYield:n(v.dividendYield,true),asOf:v.asOf,sourceUrl:safeSourceUrl(v.sourceUrl)};
}
