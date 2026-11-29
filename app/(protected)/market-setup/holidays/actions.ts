'use server';
import { redirect } from 'next/navigation';
import { requireOwner } from '@/lib/auth/session';
import { adminClient } from '@/lib/auth/supabase';

export async function updateHoliday(form: FormData): Promise<void> {
  await requireOwner();
  const date = form.get('date'), state = form.get('state'), note = form.get('note');
  try {
    if (typeof date !== 'string' || !/^202[67]-\d{2}-\d{2}$/.test(date) || typeof note !== 'string' || !note.trim() || note.trim().length > 500 || (state !== 'closed' && state !== 'open')) throw new Error('Invalid calendar edit');
    const parsed = new Date(`${date}T00:00:00Z`);
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) throw new Error('Invalid date');
    const result = await adminClient().rpc('market_set_holiday', { p_date: date, p_is_closed: state === 'closed', p_note: note.trim() });
    if (result.error) throw new Error('Calendar update failed');
  } catch { redirect('/market-setup/holidays?status=error'); }
  redirect('/market-setup/holidays?status=success');
}
