/** SQL numeric is the authority. Exact decimal strings cross the JS boundary. */
export const OUTCOME_POLICY_VERSION='eod-diagnostic-v1';
export const OUTCOME_DEFINITION='EOD first-target/stop/56-day research diagnostic; gross raw-close return excludes fees and dividends.';
export const VETO_DEFINITION='BUY-only independent rejected-proposal outcomes; isolated first-target/stop/horizon close-out, not attainable portfolio wealth.';
export function exactDecimal(value){if(value===null)return null;if(typeof value!=='string'||! /^-?\d{1,30}(?:\.\d{1,12})?$/.test(value))throw Error('Exact decimal string required');return value;}
export function exactMinorMoney(value){if(value===null)return null;if(typeof value!=='string'||! /^-?\d{1,30}$/.test(value))throw Error('Exact minor-unit string required');const n=BigInt(value),a=n<0n?-n:n;return `${n<0n?'-':''}${a/100n}.${String(a%100n).padStart(2,'0')}`;}
export function metricCount(value){if(!Number.isSafeInteger(value)||value<0)throw Error('Valid metric count required');return value;}
