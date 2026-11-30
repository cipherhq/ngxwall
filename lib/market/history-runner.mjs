/** One durable step per invocation. SQL alone owns ordering, claims, retry
 * counts, backoff and atomic completion. No process-local retry or wait. */
export async function runHistoryStep(operations) {
 const target=await operations.claim();
 if(!target) return {status:'idle'};
 try {
  if(target.step==='summary') await operations.summary(target);
  else if(target.step==='shares') await operations.shares(target);
  else if(target.step==='import') return {status:'loaded',tradeDate:target.trade_date,count:await operations.import(target)};
  else throw new Error('invalid_document');
  return {status:'advanced',tradeDate:target.trade_date};
 } catch(error) {
  const allowed=['deferred','request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict'];
  const reason=error instanceof Error && allowed.includes(error.message) ? error.message : 'invalid_document';
  await operations.fail(target,reason);
  return {status:reason==='deferred'?'deferred':'failed',tradeDate:target.trade_date,reason};
 }
}
