import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {computeSignal} from '../lib/signals/policy.mjs';

const database=process.env.PGDATABASE??'';
function psql(sql){const run=spawnSync('psql',['-X','-A','-t','-v','ON_ERROR_STOP=1'],{input:sql,encoding:'utf8'});assert.equal(run.status,0,run.stderr);return run.stdout.trim();}
test('actual JavaScript signal price proof matches independent SQL at 15 and 20 observed sessions',{skip:!database.includes('disposable')},()=>{
 const calendar=JSON.parse(psql("select json_agg(json_build_object('calendar_date',calendar_date,'is_trading_day',is_trading_day) order by calendar_date) from public.market_calendar where market='NGX' and calendar_date between '2026-10-01' and '2026-12-06';"));
 const days=calendar.filter(d=>d.is_trading_day&&d.calendar_date<'2026-12-04').slice(-20);
 for(const count of [15,20]){
  const history=days.slice(20-count).map((d,i)=>({market:'NGX',currency:'NGN',symbol:'PARITY',trade_date:d.calendar_date,close:(100+i*.1234).toFixed(4),volume:250000+i*3333}));
  const current={symbol:'PARITY',name:'Synthetic',market:'NGX',currency:'NGN',tradeDate:'2026-12-04',stale:false,price:106.6667,volume:266667};
  const s=computeSignal(current,{calendar,history,houseRules:{pauseNewTrades:false,stopPct:10,target1Pct:15,target2Pct:30},now:new Date('2026-12-06T05:00:00Z')});
  assert.ok(s.score!==null);
  const weighted=['Momentum','Volume','Liquidity'].reduce((a,name)=>a+s.components.find(c=>c.name===name).value,0);
  const facts={momentum20Pct:s.momentum20Pct,momentumStartDate:s.momentumStartDate,historyObservations:s.historyObservations,avgVolume20:s.avgVolume20,avgDailyValue:s.avgDailyValue,volume:s.volume,priceWeighted:weighted,history:s.historyProof};
  const rows=[...history.map(r=>`('NGX','PARITY','NGN','${r.trade_date}',${r.close},${r.volume},'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20${r.trade_date.split('-').reverse().join('-')}.pdf','2026-12-04T18:00:00Z')`),"('NGX','PARITY','NGN','2026-12-04',106.6667,266667,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf','2026-12-04T18:00:00Z')"].join(',');
  const sql=`begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end$$;
insert into public.market_instruments(market,symbol,currency,name) values('NGX','PARITY','NGN','Synthetic');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url,imported_at) values ${rows};
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities,verified_at) select trade_date,source_url,repeat('a',64),1,'[{"symbol":"PARITY","name":"Synthetic"}]','2026-12-04T18:01:00Z' from public.market_eod_prices where symbol='PARITY';
select public.forecast_verified_price_facts('PARITY','2026-12-04','2026-12-06T05:00:00Z')=$facts$${JSON.stringify(facts)}$facts$::jsonb;
rollback;`;
  const output=psql(sql);assert.match(output,/(?:^|\n)t(?:\n|$)/,`JS and SQL price proofs differ for ${count} observations: ${output}`);
 }
});
