import 'server-only';
import { revalidateTag } from 'next/cache';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';
import { parseInstrumentSetup,parseCalendarSetup } from './setup-parser.mjs';

export async function importMarketSetup(kind:string,csv:string,source:string,verified:boolean):Promise<number> {
 await requireOwner();
 if(!verified || typeof source!=='string' || source.length>1000) throw Error('Verification required');
 let url:URL;
 try { url=new URL(source); } catch { throw Error('Invalid source'); }
 if(url.protocol!=='https:' || !['ngxgroup.com','doclib.ngxgroup.com'].includes(url.hostname) || url.port || url.username || url.password || url.search || url.hash) throw Error('Invalid source');
 const records=kind==='instruments' ? parseInstrumentSetup(csv) : kind==='calendar' ? parseCalendarSetup(csv) : null;
 if(!records) throw Error('Invalid setup type');
 const result=await adminClient().rpc('import_market_setup',{p_kind:kind,p_records:records,p_source:url.href});
 if(result.error || typeof result.data!=='number') throw Error('Setup import failed');
 revalidateTag('market-public',{expire:0});
 return result.data;
}
