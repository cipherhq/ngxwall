// Read-only provider comparison. No raw feed storage or production writes.
import {pathToFileURL} from 'node:url';

export async function evaluate(provider, date, env = process.env, request = fetch) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      new Date(date).toISOString().slice(0,10) !== date) throw Error('Invalid session');
  if (!['investo','ngn'].includes(provider)) throw Error('Unknown provider');
  const investo = provider === 'investo';
  const token = env[investo ? 'INVESTO_API_KEY' : 'NGN_MARKET_API_KEY'];
  if (!token) throw Error('Provider key missing');
  const seen = new Set();
  let matching = 0, undated = 0, invalid = 0, total, pages;
  for (let page = 1; page <= 10; page++) {
    const url = investo ? 'https://investo.ng/api/v1/stocks'
      : 'https://api.ngnmarket.com/v1/companies?limit=25&page=' + page;
    const response = await request(url, {
      headers: {Authorization: 'Bearer ' + token}, redirect: 'error',
      signal: AbortSignal.timeout(10000), cache: 'no-store'
    });
    if (!response.ok) throw Error('Provider HTTP ' + response.status);
    const body = await response.json();
    const rows = investo ? body.data : body.data?.data;
    const p = investo ? {page:1,total_pages:1,total:body.meta?.count} : body.data?.pagination;
    if (!Array.isArray(rows) || !rows.length || p?.page !== page ||
        !Number.isSafeInteger(p.total) || !Number.isSafeInteger(p.total_pages) ||
        p.total_pages < page || p.total_pages > 10 ||
        (page > 1 && (total !== p.total || pages !== p.total_pages))) throw Error('Incomplete feed');
    total = p.total;
    pages = p.total_pages;
    for (const row of rows) {
      const symbol = typeof row.symbol === 'string' && row.symbol.trim().toUpperCase();
      if (!symbol || seen.has(symbol)) throw Error('Missing or duplicate symbol');
      seen.add(symbol);
      if (!Number.isFinite(row.price) || row.price <= 0 ||
          !Number.isSafeInteger(row.volume) || row.volume < 0) invalid++;
      else if (typeof row.trade_date !== 'string' ||
               !/^\d{4}-\d\d-\d\d(?:T00:00:00)?$/.test(row.trade_date)) undated++;
      else if (row.trade_date.slice(0,10) === date) matching++;
    }
    if (page === pages) break;
  }
  if (seen.size !== total) throw Error('Partial universe');
  return {provider,date,total,matching,undated,invalid,otherDates:total-matching-undated-invalid};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(await evaluate(process.argv[2],process.argv[3])); }
  catch (error) {
    console.error(/^(Provider key missing|Provider HTTP \d{3}|Partial universe|Incomplete feed|Missing or duplicate symbol)$/.test(error.message)
      ? error.message : 'Provider evaluation failed');
    process.exitCode = 1;
  }
}
