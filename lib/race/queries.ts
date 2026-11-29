import 'server-only';
import {unstable_noStore as noStore} from 'next/cache';
import {requireUser,requireOwner} from '@/lib/auth/session';
import {adminClient} from '@/lib/auth/supabase';
import {projectRace,type RaceSources,type RaceState} from './projection.mjs';
export type {RaceState,RaceRow,InceptionRow,BenchmarkObservation} from './projection.mjs';
export async function getRaceState(scope:'shared'|'mine'):Promise<RaceState>{const u=await requireUser();noStore();try{const r=await adminClient().rpc('race_read_sources',{p_actor:u.id,p_scope:scope});if(r.error||!r.data)throw Error();return projectRace(r.data as RaceSources,scope);}catch{console.error('Race state unavailable');return {scope,unavailable:true,reasons:['Performance history is temporarily unavailable.'],asOf:null,interval:null,rows:[],sinceInception:[],definition:'Observed genuine post-activation valuations. Common ₦1,000,000 dummy reference; no annualization.'};}}
export async function getBenchmarkSetup():Promise<{owner:true;unavailable:boolean;observations:import('./projection.mjs').BenchmarkObservation[]}>{const u=await requireOwner();noStore();try{const r=await adminClient().rpc('race_benchmark_setup',{p_actor:u.id});if(r.error)throw Error();return {owner:true,unavailable:false,observations:r.data??[]};}catch{return {owner:true,unavailable:true,observations:[]};}}
