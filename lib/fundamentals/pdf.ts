import 'server-only';
import{join}from'node:path';
import{PRIMARY_MAX_BYTES,PRIMARY_MAX_PAGES,PrimaryDocumentError}from'./fetch.mjs';
/** Extract bounded text only; never execute PDF JavaScript or load resources. */
export async function validatePrimaryPdf(body:Uint8Array,deadlineAt=Date.now()+55_000):Promise<number>{
 const checkTime=()=>{if(Date.now()>=deadlineAt-1000)throw Error('Primary PDF validation deferred');};checkTime();
 if(body.length<5||body.length>PRIMARY_MAX_BYTES)throw new PrimaryDocumentError('pdf_invalid');
 const{getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
 const task=getDocument({data:new Uint8Array(body),enableXfa:false,disableFontFace:true,useSystemFonts:false,useWorkerFetch:false,stopAtErrors:true,disableAutoFetch:true,disableStream:true,standardFontDataUrl:join(process.cwd(),'node_modules/pdfjs-dist/standard_fonts/')});
 try{
  const pdf=await task.promise;checkTime();if(pdf.numPages<1||pdf.numPages>PRIMARY_MAX_PAGES)throw new PrimaryDocumentError('page_limit');let chars=0;
  for(let n=1;n<=pdf.numPages;n++){checkTime();const page=await pdf.getPage(n);try{const content=await page.getTextContent();checkTime();for(const item of content.items)if('str'in item){chars+=item.str.length;if(chars>40*1024*1024)throw new PrimaryDocumentError('text_extraction_limit');}}finally{page.cleanup();}}
  return pdf.numPages;
 }catch(error){if(error instanceof PrimaryDocumentError)throw error;if(error instanceof Error&&['InvalidPDFException','MissingPDFException','PasswordException'].includes(error.name))throw new PrimaryDocumentError('pdf_invalid');throw error;}
 finally{await task.destroy();}
}
