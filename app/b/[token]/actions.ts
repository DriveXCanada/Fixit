'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { ActionResult } from '@/lib/action-result';
import { withRole } from '@/lib/db';
import { notifyDriverCancelled, notifyTimeChangeAnswered, notifyTookSuggestedTime, notifyUpdateAnswered } from '@/lib/notify';

// Driver actions from the status link. The secret token in the link is the
// driver's only key; each database function checks it.

const TOKEN = /^[0-9a-f-]{36}$/;

export async function cancelBooking(token: string, then: 'stay' | 'rebook'): Promise<ActionResult> {
  if (!TOKEN.test(token)) return { error: 'Booking not found.' };
  let id: string;
  try {
    id = await withRole('app_anon', null, async (db) =>
      (await db.query<{ id: string }>('select public.cancel_booking_by_driver($1) as id', [token])).rows[0].id);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === 'P0001') return { error: e.message?.includes('started') ? 'This appointment has already started. Please call the shop.' : 'This booking can no longer be cancelled.' };
    return { error: 'Booking not found.' };
  }
  await notifyDriverCancelled(id);
  if (then === 'rebook') {
    const slug = await withRole('app_anon', null, async (db) =>
      (await db.query<{ shop_slug: string; job_id: string }>('select shop_slug, job_id from public.get_booking_status($1)', [token])).rows[0]);
    redirect(`/s/${slug.shop_slug}?${new URLSearchParams({ job: slug.job_id })}`);
  }
  revalidatePath(`/b/${token}`);
  return { message: 'Cancelled. The shop has been told.' };
}

export async function takeSuggestedTime(token: string, startIso: string): Promise<ActionResult> {
  if (!TOKEN.test(token)) return { error: 'Booking not found.' };
  const start = new Date(startIso);
  if (Number.isNaN(start.getTime())) return { error: 'That time is not valid.' };
  let created: { booking_id: string; public_token: string };
  try {
    created = await withRole('app_service', null, async (db) =>
      (await db.query<{ booking_id: string; public_token: string }>(
        'select booking_id, public_token from public.take_suggested_time($1, $2)', [token, start])).rows[0]);
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'P0001' || e.code === 'P0002') return { error: 'Sorry, that time was just taken. Try another one.' };
    console.error(err);
    return { error: 'Something went wrong. Please try again.' };
  }
  await notifyTookSuggestedTime(created.booking_id);
  redirect(`/b/${created.public_token}?sent=1`);
}

export async function answerUpdate(token: string, updateId: string, response: 'approved' | 'declined'): Promise<ActionResult> {
  if (!TOKEN.test(token) || !TOKEN.test(updateId)) return { error: 'Update not found.' };
  let bookingId: string;
  try {
    bookingId = await withRole('app_anon', null, async (db) =>
      (await db.query<{ id: string }>('select public.respond_to_update($1, $2, $3) as id', [token, updateId, response])).rows[0].id);
  } catch {
    return { error: 'This has already been answered.' };
  }
  await notifyUpdateAnswered(bookingId, response);
  revalidatePath(`/b/${token}`);
  return { message: response === 'approved' ? 'Thanks. The shop has been told to go ahead.' : 'Thanks. The shop has been told not to go ahead.' };
}

export async function answerTimeChange(token: string, changeId: string, accept: boolean): Promise<ActionResult> {
  if (!TOKEN.test(token) || !TOKEN.test(changeId)) return { error: 'Not found.' };
  // The change must belong to this link's booking.
  const ok = await withRole('app_anon', null, async (db) =>
    (await db.query('select 1 from public.open_time_change_for_token($1) where id = $2', [token, changeId])).rowCount);
  if (!ok) return { error: 'This has already been answered or has expired.' };
  try {
    await withRole('app_service', null, (db) => db.query('select public.answer_time_change($1, $2, $3)', [changeId, accept, 'link']));
  } catch {
    return { error: 'This has already been answered or has expired.' };
  }
  await notifyTimeChangeAnswered(changeId);
  redirect(`/b/${token}?${accept ? 'moved' : 'kept'}=1`);
}
