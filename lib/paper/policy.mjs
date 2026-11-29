import {createHash} from 'node:crypto';
/** Stable shared opportunity identity excludes computation time and private state. */
export function opportunityFingerprint(signal,bucket='satellite'){
 const {asOf,...stable}=signal;void asOf;
 return createHash('sha256').update(JSON.stringify({signal:stable,bucket})).digest('hex');
}
export function minorMoney(value){if(typeof value!=='string'||! /^-?\d{1,20}$/.test(value))throw Error('Exact minor-unit string required');const n=BigInt(value),v=n<0n?-n:n;return `${n<0n?'-':''}${v/100n}.${String(v%100n).padStart(2,'0')}`;}
export function fees(policy,side,gross){const ceil=(n,d)=>(n+d-1n)/d;const f=policy[side];let total=BigInt(f.fixedMinor);for(const c of f.components){const text=String(c.bps);if(!/^\d+(\.\d{1,4})?$/.test(text))throw Error('Invalid fee');const[w,d='']=text.split('.');const bps=BigInt(w)*10000n+BigInt(d.padEnd(4,'0'));total+=ceil(gross*bps,100000000n);}return total>BigInt(f.minimumMinor)?total:BigInt(f.minimumMinor);}
