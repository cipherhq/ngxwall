import 'server-only';
import {unstable_cache} from 'next/cache';
import {adminClient} from '@/lib/auth/supabase';
import {isEodDateReady,watDate} from './validation.mjs';
import {investoEvents,readQuotes} from './provider-quotes.mjs';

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

async function completedSession(history = false) {
  const now = new Date(), today = watDate(now);
  const {data,error} = await adminClient().from('market_calendar')
    .select('calendar_date,is_trading_day').eq('market','NGX')
    .lte('calendar_date',today).order('calendar_date',{ascending:false}).limit(10);
  if (error || !data?.length) return null;
  for (const [index,day] of data.entries()) {
    const expected = new Date(Date.parse(today+'T00:00:00Z')-index*86400000).toISOString().slice(0,10);
    if (day.calendar_date!==expected || typeof day.is_trading_day!=='boolean') return null;
    if (!day.is_trading_day) continue;
    if (!isEodDateReady(expected,now)) {
      if (history) continue;
      return null;
    }
    return expected;
  }
  return null;
}

export async function ownerQuotes() {
  if (!process.env.NGN_MARKET_API_KEY) return [];
  const session = await completedSession();
  if (!session) return [];
  return (await cached(session)).filter(row=>row.date===session);
}

const signals = unstable_cache(async (session:string) => {
  try {
    const response = await fetch('https://investo.ng/api/v1/signals?limit=100',{
      headers:{Authorization:'Bearer '+process.env.INVESTO_API_KEY},
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000)
    });
    if (!response.ok) throw Error('HTTP '+response.status);
    const body = await response.json();
    if (body.ok !== true) throw Error('Invalid response');
    return investoEvents(body.data,Date.now()).filter(e=>watDate(new Date(e.time))<=session);
  } catch (error) {
    console.error('Investo signals unavailable',session,error instanceof Error && /^HTTP \d{3}$/.test(error.message)?error.message:'feed or transport error');
    return [];
  }
},['investo-events-v1'],{revalidate:14400});

export async function ownerEvents() {
  if (!process.env.INVESTO_API_KEY) return [];
  const session = await completedSession(true);
  if (!session) return [];
  return (await signals(session)).filter(e=>e.time>=Date.now()-30*86400000);
}

import {selectFacts,vendorRatios} from './investo-facts.mjs';

const fundamentals = unstable_cache(async (symbol:string) => {
  try {
    const response=await fetch('https://investo.ng/api/v1/fundamentals/'+encodeURIComponent(symbol),{
      headers:{Authorization:'Bearer '+process.env.INVESTO_API_KEY},
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)
    });
    if (!response.ok) throw Error('HTTP '+response.status);
    const body=await response.json();
    if (body?.ok!==true||body.meta?.symbol!==symbol||!Array.isArray(body.data))throw Error('Invalid response');
    const now=new Date(),facts=selectFacts(body.data,now),vendor=vendorRatios(body,symbol,now);
    console.info('Investo coverage',symbol,Boolean(facts),Boolean(vendor));
    return {facts,vendor};
  } catch (error) {
    const reason=error instanceof Error&&/^(HTTP \d{3}|Invalid response)$/.test(error.message)?error.message:
      error instanceof Error&&error.name==='TimeoutError'?'timeout':'transport or JSON';
    console.error('Investo fundamentals unavailable',symbol,reason);
    return {facts:null,vendor:null};
  }
},['investo-facts-v2'],{revalidate:43200});

export async function ownerFacts(symbols:string[]) {
  if (!process.env.INVESTO_API_KEY) return [];
  return Promise.all(symbols.slice(0,5).filter(s=>/^[A-Z0-9&.-]{1,24}$/.test(s)&&!/^\.+$/.test(s))
    .map(async symbol=>({symbol,...await fundamentals(symbol)})));
}
