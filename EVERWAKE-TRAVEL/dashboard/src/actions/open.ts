'use server';
import { after } from 'next/server';
import { revalidatePath } from 'next/cache';
import { forPublic } from '@/lib/db';
import { openAction, say } from '@/lib/open';
import { pingOutbox } from '@/lib/engine';
import { reason } from '@/lib/reasons';
type R = { ok: boolean; reason?: string; token?: string; number?: string; again?: boolean };
const WORDS: Record<string, [string, string]> = {
  quote_expired: ['The price on this offer has expired. Ask the agency for today’s price.', 'انتهت صلاحية السعر في هذا العرض. اطلب من الشركة سعر اليوم.'], sold_out: ['The last place has just gone. The agency will suggest another option.', 'نفد آخر مكان الآن. ستقترح عليك الشركة خياراً آخر.'],
  answer_every_line: ['Answer every line first.', 'أجب على كل البنود أولاً.'], name_missing: ['Write your name.', 'اكتب اسمك.'], bad_phone: ['Check the phone number.', 'راجع رقم التليفون.'] };
export const acceptOffer = openAction('accept', async (f, { t }) => {
  const names = f.all('traveler').map((x) => x.trim().slice(0, 120)); const kinds = f.all('kind'); const people = names.map((full_name, i) => ({ full_name, kind: ['adult', 'child', 'infant'].includes(kinds[i]) ? kinds[i] : 'adult' })).filter((x) => x.full_name);
  const opts = f.all('option').filter((x) => /^[0-9a-f-]{36}$/i.test(x));
  const r = await forPublic((d) => d.val<R>('select travel.accept_quote($1, $2, $3, $4)', [f.str('token'), opts, JSON.stringify(people), f.str('note').slice(0, 1500)]));
  if (!r.ok) return say(r.reason && WORDS[r.reason] ? t(...WORDS[r.reason]) : reason(r, t)); after(() => pingOutbox()); revalidatePath(`/q/${f.str('token')}`); return { ok: true, data: { token: r.token, number: r.number } };
});
export const refuseOffer = openAction('refuse', async (f, { t }) => {
  const r = await forPublic((d) => d.val<R>('select travel.decline_quote($1, $2)', [f.str('token'), [f.str('why'), f.str('more')].filter(Boolean).join(': ').slice(0, 500)])); if (!r.ok) say(t('This offer is already closed.', 'هذا العرض مغلق بالفعل.')); return t('Thank you. The agency will see your answer.', 'شكراً لك. ستصل إجابتك إلى الشركة.');
});
export const answerRequest = openAction('answer', async (f, { t }) => {
  const by = f.str('by'); if (!by) say(t('Write your name, so the agency knows who confirmed.', 'اكتب اسمك لتعرف الشركة من أكّد.')); const pick = (p: string) => Object.fromEntries(f.all(`${p}id`).map((id) => [id, f.str(`${p}-${id}`)]).filter(([, v]) => v === 'confirmed' || v === 'declined'));
  const r = await forPublic((d) => d.val<R>('select travel.supplier_answer($1, $2, $3, $4, $5)', [f.str('token'), JSON.stringify({ items: pick('item'), special: pick('special') }), f.str('ref'), f.str('note'), by]));
  if (!r.ok) return say(r.reason && WORDS[r.reason] ? t(...WORDS[r.reason]) : t('This request was already answered.', 'تمت الإجابة على هذا الطلب بالفعل.')); after(() => pingOutbox()); return t('Sent to the agency. Thank you.', 'أُرسل إلى الشركة. شكراً لك.');
}, 60);
export const setRooms = openAction('rooms', async (f, { t }) => {
  const total = f.num('total'), from = f.date('from'), to = f.date('to') ?? f.date('from'); if (!from || !to || to < from) say(t('Check the dates.', 'راجع التواريخ.')); const stop = f.bool('stop'); if (!stop && (total == null || total < 0 || total > 5000)) say(t('Write how many rooms.', 'اكتب عدد الغرف.'));
  const r = await forPublic((d) => d.val<R & { days?: number }>('select travel.supplier_set_allotment($1, $2, $3, $4, $5, $6, $7)', [f.str('token'), f.uuid('product'), f.uuid('room'), from, to, Math.round(total ?? 0), stop])); if (!r.ok) say(t('That could not be saved.', 'لم يتم الحفظ.')); return t('Saved', 'تم الحفظ');
}, 200);
export const proposeRate = openAction('rate', async (f, { t }) => {
  const cost = f.num('cost'), from = f.date('from'), to = f.date('to'); if (!from || !to || to < from) say(t('Check the dates.', 'راجع التواريخ.')); if (!cost || cost <= 0) say(t('Write the net price.', 'اكتب السعر الصافي.'));
  const r = await forPublic((d) => d.val<R>('select travel.supplier_propose_rate($1, $2, $3, $4, $5, $6, $7, $8)', [f.str('token'), f.uuid('product'), f.uuid('room'), f.str('meal'), from, to, cost, f.str('currency') || 'USD'])); if (!r.ok) say(t('That could not be sent.', 'لم يتم الإرسال.')); return t('Sent. The agency approves it before it is used.', 'أُرسل. تعتمده الشركة قبل استخدامه.');
}, 100);
export const rateTrip = openAction('stars', async (f, { t }) => {
  const n = f.num('rating'); if (!n || n < 1 || n > 5) say(t('Choose from 1 to 5.', 'اختر من 1 إلى 5.')); const r = await forPublic((d) => d.val<R>('select travel.rate_trip($1, $2, $3)', [f.str('token'), n, f.str('note')])); if (!r.ok) say(t('You can rate the trip once it has started.', 'يمكنك تقييم الرحلة بعد بدايتها.')); return t('Thank you. The agency reads every one.', 'شكراً لك. تقرأ الشركة كل تقييم.');
});
export const leaveNumber = openAction('lead', async (f, { t, lang }) => {
  if (f.str('website')) return t('Thank you.', 'شكراً لك.');   // a field people never see: only robots fill it
  const r = await forPublic((d) => d.val<R>('select travel.landing_lead($1, $2, $3)', [f.str('agency'), f.str('package'), JSON.stringify({ name: f.str('name').slice(0, 120), phone: f.str('phone'), adults: f.num('adults') ?? undefined, departure_id: f.uuid('departure') ?? undefined, when: f.str('when').slice(0, 120), note: f.str('note').slice(0, 1000), lang })]));
  if (!r.ok) return say(r.reason && WORDS[r.reason] ? t(...WORDS[r.reason]) : t('This page is closed now.', 'هذه الصفحة مغلقة الآن.')); return { ok: true, data: { again: !!r.again } };
}, 8);
