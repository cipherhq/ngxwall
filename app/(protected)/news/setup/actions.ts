'use server';
import {headers} from 'next/headers';
import {appOrigin} from '@/lib/auth/supabase';
import {startQualityPass} from '@/lib/news/quality';
import {runNewsIngestion} from '@/lib/news/ingest';
import { redirect } from 'next/navigation';
import { requireOwner } from '@/lib/auth/session';
import { reconcileUsage, recoverUnverifiedMaximum, resumeTagging, setDailyCap as updateCap } from '@/lib/llm/admin';
import { setNewsSourceEnabled } from '@/lib/news/queries';

export async function toggleSource(form:FormData):Promise<void> {
  await requireOwner();
  const id=form.get('source'), enabled=form.get('enabled');
  try {
    if(typeof id!=='string'||(enabled!=='true'&&enabled!=='false'))throw Error('Invalid source');
    await setNewsSourceEnabled(id,enabled==='true');
  } catch { redirect('/news/setup?state=failed'); }
  redirect('/news/setup?state=saved');
}
export async function setDailyCap(form:FormData):Promise<void> {
  await requireOwner();
  try { await updateCap(form.get('cap')); }
  catch { redirect('/news/setup?state=failed'); }
  redirect('/news/setup?state=saved');
}

export async function reconcileTagUsage(form:FormData):Promise<void> {
  await requireOwner();
  try {
    if(form.get('verified')!=='yes')throw Error('Verification required');
    await reconcileUsage({reservation:form.get('reservation'),input:form.get('input'),output:form.get('output'),cached:form.get('cached'),request:form.get('request')});
  } catch { redirect('/news/setup?state=failed'); }
  redirect('/news/setup?state=saved');
}

export async function resumeNewsTagging():Promise<void> {
  await requireOwner();
  try { await resumeTagging(); } catch { redirect('/news/setup?state=failed'); }
  redirect('/news/setup?state=saved');
}

/** One owner-authorized pass; ordinary source claims/backoff still apply. */
export async function startNewsQualityPass():Promise<void>{
 await requireOwner();
 try{
  if((await headers()).get('origin')!==appOrigin())throw Error('Same origin required');
  await runNewsIngestion();
  await startQualityPass();
 }catch{redirect('/news/setup?state=quality_unavailable');}
 redirect('/news/setup?state=quality_started');
}

/** Same-origin owner action; proxy enforces the existing per-user write quota. */
export async function chargeUnverifiedMaximum(form:FormData):Promise<void>{
 await requireOwner();
 try{
  if((await headers()).get('origin')!==appOrigin()||form.get('conservative')!=='yes')throw Error('Conservative recovery confirmation required');
  await recoverUnverifiedMaximum(form.get('reservation'));
 }catch{redirect('/news/setup?state=failed');}
 redirect('/news/setup?state=conservative_settled');
}
