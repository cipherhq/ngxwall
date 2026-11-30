import 'server-only';
import {randomUUID} from 'node:crypto';
import type {ReactNode} from 'react';
import {adminClient} from '@/lib/auth/supabase';
import {requireUser} from '@/lib/auth/session';
import {RefreshReceipt} from '@/components/auto-refresh';
import {refreshUrl,type ReadReceipt} from './coordinator.mjs';
import {refreshReadState} from './read-state';

type Query=Record<string,string|string[]|undefined>;
type PageProps={searchParams?:Promise<Query>};
function key(path:string,query:Query) {
 const params=new URLSearchParams();
 for(const [name,value] of Object.entries(query))for(const item of Array.isArray(value)?value:value===undefined?[]:[value])params.append(name,item);
 const result=refreshUrl(path+(params.size?'?'+params.toString():''));
 if(!result)throw Error('Invalid private page URL');return result;
}
export function withRefreshReceipt(page:()=>ReactNode|Promise<ReactNode>,path:string):(props:PageProps)=>Promise<ReactNode>;
export function withRefreshReceipt<P extends object>(page:(props:P)=>ReactNode|Promise<ReactNode>,path:string):(props:P)=>Promise<ReactNode>;
export function withRefreshReceipt<P extends object>(page:(props:P)=>ReactNode|Promise<ReactNode>,path:string) {
 return async function RefreshedPrivatePage(props:P) {
  await requireUser();
  return refreshReadState.run({failed:false},async()=>{
   // Every page's stored reads finish before the receipt is constructed. The
   // unchanged client boundary commits this receipt with the new route data.
   const node=await page(props);
   const query=await ((props as PageProps).searchParams??Promise.resolve({}));
   const date=new Date(Date.now()+3_600_000).toISOString().slice(0,10);
   const calendar=await adminClient().from('market_calendar').select('calendar_date,is_trading_day').eq('market','NGX').eq('calendar_date',date).maybeSingle();
   const known=!calendar.error && calendar.data?.calendar_date===date && typeof calendar.data.is_trading_day==='boolean';
   const receipt:ReadReceipt={id:randomUUID(),url:key(path,query),completedAt:new Date().toISOString(),ok:!calendar.error&&!refreshReadState.getStore()?.failed,calendar:{date,isTradingDay:known?calendar.data!.is_trading_day:null}};
   return <><RefreshReceipt value={receipt}/>{node}</>;
  });
 };
}
