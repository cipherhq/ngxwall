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
