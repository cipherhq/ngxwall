/** Read every advertised row despite PostgREST's server-side max_rows. Count
 * changes, errors, missing counts, invalid pages and bounds fail closed. A
 * bounded prefix is allowed only when callers explicitly request one. */
export async function fetchCompletePages(fetchPage,{maxRows,pageSize=500,allowPrefix=false}) {
  if (typeof fetchPage!=='function' || !Number.isSafeInteger(maxRows) || maxRows<1 || !Number.isSafeInteger(pageSize) || pageSize<1 || pageSize>1000) return null;
  const output=[]; let expected=null, target=null;
  try {
    while (true) {
      const result=await fetchPage(output.length,output.length+pageSize-1);
      if (result?.error || !Array.isArray(result?.data) || !Number.isSafeInteger(result?.count) || result.count<0 || result.data.length>pageSize) return null;
      if (expected===null) {
        expected=result.count;
        if (!allowPrefix && expected>maxRows) return null;
        target=Math.min(expected,maxRows);
      } else if (result.count!==expected) return null;
      if (result.data.length > expected-output.length) return null;
      if (output.length + result.data.length > target) output.push(...result.data.slice(0,target-output.length));
      else output.push(...result.data);
      if (output.length===target) return output;
      if (result.data.length===0 || output.length>target) return null;
    }
  } catch { return null; }
}
