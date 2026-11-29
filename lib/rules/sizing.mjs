import {validateRules} from './policy.mjs';
// Four decimal NGN units throughout. Every cap divides down; no binary float money math.
const SCALE=10000n,LIMIT=10000000000000000n;
function scaled(value,places){if(typeof value!=='string'||!new RegExp('^\\d{1,12}(?:\\.\\d{1,'+places+'})?$').test(value))throw Error('Enter valid nonnegative decimal amounts');const[w,f='']=value.split('.');const n=BigInt(w)*SCALE+BigInt(f.padEnd(4,'0'));if(n>LIMIT)throw Error('Amount exceeds supported limit');return n;}
const pct=(v)=>BigInt(Math.round(v*100));
const amount=(v)=>`${v/SCALE}.${String(v%SCALE).padStart(4,'0')}`;
export function calculateSize(input,ruleInput,signal){
 const rules=validateRules(ruleInput);
 if(!signal||!signal.eligible||signal.stale||signal.market!=='NGX'||signal.currency!=='NGN'||!signal.sector||!signal.positiveVolume)throw Error('Fresh eligible signal, known sector and trading volume are required');
 const allowed=['equity','cash','positionExposure','sectorExposure','coreExposure','satelliteExposure','drawdown','bucket'];
 if(!input||Object.keys(input).length!==allowed.length||Object.keys(input).some(k=>!allowed.includes(k)))throw Error('Complete account snapshot required');
 const equity=scaled(input.equity,2),cash=scaled(input.cash,2),position=scaled(input.positionExposure,2),sector=scaled(input.sectorExposure,2),core=scaled(input.coreExposure,2),satellite=scaled(input.satelliteExposure,2),entry=scaled(signal.entry,4),daily=scaled(signal.avgDailyValue,4),drawdown=scaled(input.drawdown,2);
 if(equity<=0n||entry<=0n||daily<=0n||drawdown>100n*SCALE||!['core','satellite'].includes(input.bucket)||[cash,position,sector,core,satellite].some(n=>n>equity)||core+satellite+cash>equity||position>sector||position>(input.bucket==='core'?core:satellite))throw Error('Inconsistent account snapshot');
 // Round personal stop upward: risk distance never grows by rounding and notional limits still floor.
 const stop=(entry*(10000n-pct(rules.stopPct))+9999n)/10000n;
 if(stop<=0n||stop>=entry)throw Error('Invalid personal stop');
 const risk=equity*pct(rules.riskPerTrade)/10000n/(drawdown>=BigInt(Math.round(rules.halfRiskDrawdown*100))*100n?2n:1n);
 const remaining=(allocation,existing)=>{const a=equity*pct(allocation)/10000n-existing;return a>0n?a:0n;};
 const caps={risk:risk/(entry-stop),allocation:remaining(input.bucket==='core'?rules.coreAllocation:rules.satelliteAllocation,input.bucket==='core'?core:satellite)/entry,position:remaining(input.bucket==='core'?rules.maxCorePosition:rules.maxSatellitePosition,position)/entry,sector:remaining(rules.maxSector,sector)/entry,cash:remainingCash(cash,equity,rules.cashAllocation)/entry,liquidity:(daily*pct(rules.maxDailyValue)/10000n)/entry};
 const blocked=rules.pauseNewTrades||drawdown>=BigInt(Math.round(rules.haltDrawdown*100))*100n;
 const shares=blocked?0n:Object.values(caps).reduce((a,b)=>a<b?a:b);
 return {shares:shares.toString(),entry:amount(entry),personalStop:amount(stop),notional:amount(shares*entry),actualRisk:amount(shares*(entry-stop)),riskBudget:amount(risk),caps:Object.fromEntries(Object.entries(caps).map(([k,v])=>[k,v.toString()])),blocked,feesIncluded:false};
}
function remainingCash(cash,equity,reserve){const a=cash-equity*pct(reserve)/10000n;return a>0n?a:0n;}
