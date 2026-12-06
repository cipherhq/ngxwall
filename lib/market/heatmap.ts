import 'server-only';
import {unstable_noStore as noStore}from'next/cache';
import{adminClient}from'@/lib/auth/supabase';
import{requireUser}from'@/lib/auth/session';
import{decodeHeatmapSnapshot,unavailableHeatmap,type WallHeatmapState}from'./heatmap.mjs';
/** Wall-only stored read; absence of source proof is not a transport failure. */
export async function getWallHeatmap(asOf=new Date()):Promise<WallHeatmapState>{
 await requireUser();noStore();
 try{const result=await adminClient().rpc('market_wall_heatmap');if(result.error)return unavailableHeatmap(true);return decodeHeatmapSnapshot(result.data,asOf);}
 catch{return unavailableHeatmap(true);}
}
