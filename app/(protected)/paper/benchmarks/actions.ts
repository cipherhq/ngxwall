'use server';
import {headers} from 'next/headers';
import {redirect} from 'next/navigation';
import {requireOwner} from '@/lib/auth/session';
import {appOrigin} from '@/lib/auth/supabase';
import {saveBenchmarkObservation} from '@/lib/race/admin';
function field(form:FormData,key:string,max:number){const values=form.getAll(key);if(values.length!==1||typeof values[0]!=='string'||values[0].length>max)throw Error('Invalid benchmark field');return values[0];}
export async function recordBenchmark(form:FormData){
 await requireOwner();let state='failed';
 try{
  if((await headers()).get('origin')!==appOrigin())throw Error('Same origin required');
  const series=field(form,'series',40);
  const definitions={ngx_asi:{publisher:'NGX',convention:'official_price_index'},cbn_nfem:{publisher:'CBN',convention:'official_ngn_per_usd'},ng_tbill_364_net:{publisher:'DMO',convention:'364_day_net_total_return_index'}} as const;
  if(!(series in definitions))throw Error('Unknown benchmark series');
  const date=field(form,'date',10),value=field(form,'value',32),sourceUrl=field(form,'sourceUrl',2048),correctionOf=field(form,'correctionOf',36);
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(date)||!/^\d{1,16}(?:\.\d{1,12})?$/.test(value)||correctionOf&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(correctionOf))throw Error('Invalid dated observation');
  await saveBenchmarkObservation({series:series as keyof typeof definitions,date,value,sourceUrl,...definitions[series as keyof typeof definitions],...(correctionOf?{correctionOf}:{})});
  state='saved';
 }catch{}
 redirect(`/paper/benchmarks?state=${state}`);
}
