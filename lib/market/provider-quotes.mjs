export async function readQuotes(pageData) {
  const seen = new Set(), quotes = [];
  let total, pages;
  for (let page = 1; page <= 12; page++) {
    const {data, pagination: p} = await pageData(page);
    // Live free responses use pages, while the reference uses total_pages.
    const pageCount = p?.pages ?? p?.total_pages;
    if (!Array.isArray(data) || !data.length || p?.page !== page ||
        !Number.isSafeInteger(p.total) || !Number.isSafeInteger(pageCount) ||
        pageCount < page || pageCount > 12 ||
        (page > 1 && (total !== p.total || pages !== pageCount))) throw Error('Invalid pagination');
    total = p.total;
    pages = pageCount;
    for (const row of data) {
      const symbol = typeof row.symbol === 'string' && row.symbol.trim().toUpperCase();
      if (!symbol || seen.has(symbol)) throw Error('Invalid symbol');
      seen.add(symbol);
      if (!Number.isFinite(row.price) || row.price <= 0 ||
          typeof row.last_updated !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row.last_updated)) continue;
      const time = Date.parse(row.last_updated);
      if (!Number.isFinite(time) || time > Date.now()) continue;
      quotes.push({symbol,price:row.price,date:new Date(time+3600000).toISOString().slice(0,10)});
    }
    if (page === pages) break;
  }
  if (seen.size !== total) throw Error('Incomplete feed');
  return quotes;
}

export function newerQuotes(quotes, prices) {
  const official = new Map(prices.map(p=>[p.symbol,p.tradeDate]));
  return quotes.filter(q=>official.has(q.symbol) && q.date > official.get(q.symbol))
    .sort((a,b)=>b.date.localeCompare(a.date)||a.symbol.localeCompare(b.symbol));
}

const eventNames = new Map([
  ['big_mover','Large price move'], ['volume_surge','Unusual volume'],
  ['week52_high','52-week high'], ['week52_low','52-week low'],
  ['dividend','Dividend'], ['corporate_action','Corporate action'],
  ['material_filing','Results filing']
]);

export function investoEvents(rows, cutoff) {
  if (!Array.isArray(rows) || rows.length > 100) throw Error('Invalid signals');
  const events = [];
  for (const row of rows) {
    const label = eventNames.get(row?.type);
    if (!label || typeof row.symbol !== 'string' || typeof row.share_url !== 'string' ||
        !/^https:\/\/investo\.ng\/sig\/[a-zA-Z0-9_-]{1,160}$/.test(row.share_url) ||
        typeof row.detected_at !== 'string' || !/(Z|[+-]\d\d:\d\d)$/.test(row.detected_at)) continue;
    const time = Date.parse(row.detected_at);
    if (!Number.isFinite(time) || time > cutoff || time < cutoff-30*86400000) continue;
    events.push({symbol:row.symbol,label,url:row.share_url,time});
  }
  return events.sort((a,b)=>b.time-a.time);
}
