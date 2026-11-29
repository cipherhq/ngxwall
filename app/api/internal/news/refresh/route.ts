import { NextRequest,NextResponse } from 'next/server';
import { requireOwner } from '@/lib/auth/session';
import { appOrigin } from '@/lib/auth/supabase';
import { runNewsIngestion } from '@/lib/news/ingest';
export const runtime='nodejs';export const maxDuration=60;export const dynamic='force-dynamic';
export async function POST(request:NextRequest){
 await requireOwner();
 if(request.headers.get('origin')!==appOrigin())return NextResponse.json({error:'forbidden'},{status:403});
 if(request.nextUrl.search||(await request.text())!=='')return NextResponse.json({error:'invalid_request'},{status:400});
 let state='refreshed';try{const result=await runNewsIngestion();if(result.failed)state='failed';}catch{state='failed';console.error('News refresh unavailable');}
 return NextResponse.redirect(new URL(`/news/setup?state=${state}`,appOrigin()),303);
}
