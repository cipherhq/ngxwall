// Synthetic only. No acquired documents, actual financial facts or production timestamps.
import{packetFixture}from'./primary-packet.mjs';
export function precisionPacketFixture(observations={},publication={precision:'unknown',date:null,instant:null}){
 const p=packetFixture();p.version='primary-fundamentals-packet-v2';
 function visit(value){if(Array.isArray(value))return value.map(visit);if(value&&typeof value==='object'){if(Object.hasOwn(value,'publishedAt')&&Object.hasOwn(value,'target')){const{publishedAt,...citation}=value;void publishedAt;return{...citation,publication:structuredClone(publication),firstObservedAt:observations[value.target]??'2026-11-30T16:30:00.123456Z'};}return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,visit(v)]));}return value;}
 return visit(p);
}
export function eachPrecisionCitation(p,fn){function walk(v){if(Array.isArray(v)){v.forEach(walk);}else if(v&&typeof v==='object'){if(Object.hasOwn(v,'firstObservedAt')&&Object.hasOwn(v,'publication'))fn(v);else Object.values(v).forEach(walk);}}walk(p);return p;}
