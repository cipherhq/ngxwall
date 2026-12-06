import 'server-only';
import {unstable_cache} from 'next/cache';
import {adminClient} from '@/lib/auth/supabase';
import {isEodDateReady,watDate} from './validation.mjs';
import {readQuotes} from './provider-quotes.mjs';

const cached = unstable_cache(async (session:string) => {
  const signal = AbortSignal.timeout(8000);
  try {
    const rows = await readQuotes(async (page:number) => {
      const response = await fetch('https://api.ngnmarket.com/v1/companies?limit=25&page='+page,{
        headers:{Authorization:'Bearer '+process.env.NGN_MARKET_API_KEY},
        redirect:'error',cache:'no-store',signal
      });
      if (!response.ok) throw Error('HTTP '+response.status);
      return (await response.json()).data;
    });
    return rows.filter(row=>row.date===session);
  } catch (error) {
    console.error('NGN Market quotes unavailable',error instanceof Error && /^HTTP \d{3}$/.test(error.message)?error.message:'feed or transport error');
    return [];
  }
},['ngn-owner-quotes-v1'],{revalidate:14400});

export async function ownerQuotes() {
  if (!process.env.NGN_MARKET_API_KEY) return [];
  const now = new Date(), today = watDate(now);
  const {data,error} = await adminClient().from('market_calendar')
    .select('calendar_date,is_trading_day').eq('market','NGX')
    .lte('calendar_date',today).order('calendar_date',{ascending:false}).limit(10);
  if (error || !data?.length) return [];
  for (const [index,day] of data.entries()) {
    const expected = new Date(Date.parse(today+'T00:00:00Z')-index*86400000).toISOString().slice(0,10);
    if (day.calendar_date!==expected || typeof day.is_trading_day!=='boolean') return [];
    if (!day.is_trading_day) continue;
    if (!isEodDateReady(expected,now)) return [];
    const rows = await cached(expected);
    return rows.filter(row=>row.date===expected);
  }
  return [];
}
