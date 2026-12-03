// Internal error identity only. Never reflect arbitrary exception properties.
const failures=new WeakMap();
const stages=new WeakMap();
export function annotateNgxStage(error,stage){try{if(error!==null&&(typeof error==='object'||typeof error==='function'))stages.set(error,stage);}catch{}return error;}
export function ngxFailureStage(error){try{return stages.get(error)??'unknown';}catch{return 'unknown';}}
const categories=new Set(['source_http','timeout_abort','transport','admission','pdf_invalid_or_size','cache','persistence','unmapped_instrument','ambiguous_instrument']);
export function annotateNgxFailure(error,category,httpStatus=null){
 try{if(error!==null&&(typeof error==='object'||typeof error==='function')&&categories.has(category)&&!failures.has(error))failures.set(error,Object.freeze({category,httpStatus:category==='source_http'&&typeof httpStatus==='number'&&Number.isInteger(httpStatus)&&httpStatus>=100&&httpStatus<=599?httpStatus:null}));}catch{}
 return error;
}
export function ngxFailureDiagnostic(error){try{return failures.get(error)??{category:'unknown',httpStatus:null};}catch{return{category:'unknown',httpStatus:null};}}
export async function observeNgxFailure(category,work){try{return await work();}catch(error){throw annotateNgxFailure(error,category);}}
export function annotateNgxTransportFailure(error,signal){
 let category='unknown';try{if(signal.aborted)category='timeout_abort';else if(typeof DOMException!=='undefined'&&error instanceof DOMException&&(error.name==='AbortError'||error.name==='TimeoutError'))category='timeout_abort';else if(error instanceof TypeError)category='transport';}catch{}
 return annotateNgxFailure(error,category);
}
