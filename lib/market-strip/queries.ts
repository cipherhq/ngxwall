import 'server-only';
import {refreshReadFailed} from '@/lib/refresh/read-state';
import {unstable_noStore as noStore} from 'next/cache';
import {requireUser} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {buildStrip,type StripObservation,type StripSource} from './display.mjs';
import {watDate} from '@/lib/market/validation.mjs';
/** Read-only, private projection. Never imports source adapters or job claims. */
export async function getMarketStrip(){
 await requireUser();noStore();
 try{
  const db=adminClient(),now=new Date(),today=watDate(now),since=new Date(Date.parse(today+'T00:00:00Z')-370*86400000).toISOString().slice(0,10);
  const [values,sources,calendar,collection]=await Promise.all([db.rpc('strip_latest'),db.from('strip_sources').select('id,enabled,stopped,error_category,last_success_at'),db.from('market_calendar').select('calendar_date,is_trading_day').eq('market','NGX').gte('calendar_date',since).lte('calendar_date',today).order('calendar_date').limit(371),db.from('market_feature_flags').select('enabled').eq('name','ngx_collection_enabled').maybeSingle()]);
  if(values.error||sources.error||calendar.error||collection.error||!collection.data)throw Error('Strip unavailable');
  const ngxEnabled=collection.data.enabled;
  const states=(sources.data as StripSource[]).map(source=>source.id==='ngx'&&!ngxEnabled?{...source,stopped:true}:source);
  return buildStrip(values.data as StripObservation[],states,calendar.data,now);
 }catch{refreshReadFailed(true);console.error('Official strip read unavailable');return buildStrip([],[],[],new Date(),true);}
}
