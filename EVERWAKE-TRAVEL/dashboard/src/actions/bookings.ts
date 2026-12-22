'use server';
import { after } from 'next/server';
import { action, audit, job, say, type Fields } from '@/lib/action';
import type { Me } from '@/lib/auth';
import type { Db } from '@/lib/db';
import { aiOn } from '@/lib/ai';
import { unsealText } from '@/lib/crypto';
import { pingOutbox } from '@/lib/engine';
import { fromForm, store } from '@/lib/files';
import { createIntention, type Prepared } from '@/lib/paymob';
import { readPicture } from '@/lib/reading';
import { reason } from '@/lib/reasons';

type R = { ok: boolean; reason?: string } & Record<string, any>;
const mine = async (d: Db, m: Me, id: string | null) => (await d.one<{ id: string; number: string; customer_id: string; status: string; currency: string; title: string; token: string }>('select id, number, customer_id, status, currency, title, token from travel.bookings where id = $1', [id])) ?? say(m.t('That booking is not here.', 'هذا الحجز غير موجود.'));
const later = () => after(() => pingOutbox());

export const askSuppliers = action('bookings', async (d, f, m) => {
  const b = await mine(d, m, f.uuid('booking')); const items = f.all('item').filter(Boolean);
  const r = await d.val<R>('select travel.ask_suppliers($1, $2, $3)', [b.id, m.uid, items.length ? items : null]); if (!r.ok) say(reason(r, m.t)); later();
  if (!r.asked) say(r.without_supplier ? m.t('These services have no supplier yet. Choose one on each, or confirm them yourself.', 'هذه الخدمات بلا مورد. اختر مورداً لكل منها أو أكّدها بنفسك.') : m.t('There is nothing left to ask.', 'لا يوجد ما يُطلب.'));
  return r.no_contact?.length ? m.t(`Requests made. ${r.no_contact.length} have no WhatsApp or email: copy their link from the list.`, `أُنشئت الطلبات. ${r.no_contact.length} منها بلا واتساب أو إيميل: انسخ الرابط من القائمة.`) : m.t(`Asked ${r.asked} suppliers`, `أُرسل الطلب إلى ${r.asked} موردين`);
});
export const saveItem = action('bookings', async (d, f, m) => {
  const id = f.uuid('id'); const i = await d.one<{ booking_id: string; status: string; cost: number; price: number }>('select booking_id, status, cost, price from travel.booking_items where id = $1', [id]); if (!i) return say(m.t('That service is not here.', 'هذه الخدمة غير موجودة.'));
  const cost = m.can('profit') ? f.num('cost') : null;
  await d.q('update travel.booking_items set supplier_id = $2, driver = $3, pickup = $4, note = $5, confirmation_ref = $6, cost = coalesce($7, cost) where id = $1', [id, f.uuid('supplier_id'), f.str('driver'), f.str('pickup'), f.str('note'), f.str('ref'), cost]);
  if (cost != null && cost !== i.cost) await d.q(`update travel.bookings set cost = (select sum(cost) from travel.booking_items where booking_id = $1 and status <> 'cancelled') where id = $1`, [i.booking_id]);
  const st = f.opt('status'); if (st && st !== i.status && st !== 'requested') { const r = await d.val<R>(`select travel.set_item($1, $2, $3, $4, 'staff')`, [id, st, f.str('ref'), m.uid]); if (!r.ok) say(reason(r, m.t)); later(); }
  await d.val(`select travel.queue_sync($1, 'booking', $2)`, [m.agency.id, i.booking_id]); return m.t('Saved', 'تم الحفظ');
});
export const addItem = action('bookings', async (d, f, m) => {
  const b = await mine(d, m, f.uuid('booking')); if (['cancelled', 'completed'].includes(b.status)) say(reason({ reason: 'booking_closed' }, m.t));
  const price = f.num('price') ?? 0, cost = f.num('cost') ?? 0; if (!f.str('title')) say(m.t('Say what the service is.', 'اكتب اسم الخدمة.'));
  await d.q(`insert into travel.booking_items (agency_id, booking_id, position, kind, title, details, supplier_id, start_date, end_date, cost, price, source_currency, source_cost, status)
    values ($1, $2, (select coalesce(max(position), 0) + 1 from travel.booking_items where booking_id = $2), $3, $4, $5, $6, $7::date, coalesce($8::date, $7::date), $9::numeric, $10::numeric, $11, $9::numeric, 'pending')`, [m.agency.id, b.id, f.opt('kind') ?? 'extra', f.str('title').slice(0, 200), f.str('details'), f.uuid('supplier_id'), f.date('start_date'), f.date('end_date'), cost, price, b.currency]);
  await d.q('update travel.bookings set total = total + $2, cost = cost + $3, updated_at = now() where id = $1', [b.id, price, cost]); await d.val('select travel.booking_refresh($1, $2)', [b.id, m.uid]); await audit(d, m, 'add_item', 'booking', b.id, { title: f.str('title'), price });
  return m.t('Added. The total has changed: issue a new invoice if you sent one.', 'أُضيفت الخدمة وتغيّر الإجمالي: أصدر فاتورة جديدة لو أرسلت واحدة.');
});
export const setStatus = action('bookings', async (d, f, m) => {
  const b = await mine(d, m, f.uuid('booking')); const r = await d.val<R>('select travel.set_booking_status($1, $2, $3, $4)', [b.id, f.str('status'), m.uid, f.opt('note')]); if (!r.ok) say(reason(r, m.t)); later(); await audit(d, m, `status:${f.str('status')}`, 'booking', b.id);
  return m.t('Status changed', 'تغيّرت الحالة');
});
export const saveBooking = action('bookings', async (d, f, m) => {
  const b = await mine(d, m, f.uuid('booking')); await d.q('update travel.bookings set title = coalesce($2, title), assigned_to = $3, notes = $4, emergency_contact = $5, balance_due_on = $6, itinerary = $7, updated_at = now() where id = $1', [b.id, f.opt('title'), f.uuid('assigned_to'), f.str('notes'), f.str('emergency_contact'), f.date('balance_due_on'), JSON.stringify(f.json('itinerary', []))]);
  return m.t('Saved', 'تم الحفظ');
});
export const saveTraveler = action('bookings', async (d, f, m) => {
  const b = await mine(d, m, f.uuid('booking')); const v = [f.str('full_name').slice(0, 120), f.opt('kind') ?? 'adult', f.opt('gender'), f.date('birth_date'), f.opt('nationality'), f.opt('passport_no')?.toUpperCase().replace(/\s/g, '') ?? null, f.date('passport_expiry'), f.str('relation'), f.str('mobility'), f.str('dietary')]; const id = f.uuid('id');
  if (id) await d.q('update travel.booking_travelers set full_name = $3, kind = $4, gender = $5, birth_date = $6, nationality = $7, passport_no = $8, passport_expiry = $9, relation = $10, mobility = $11, dietary = $12, verified_at = case when passport_no is distinct from $8 or full_name <> $3 then null else verified_at end where id = $1 and booking_id = $2', [id, b.id, ...v]);
  else await d.q('insert into travel.booking_travelers (agency_id, booking_id, position, full_name, kind, gender, birth_date, nationality, passport_no, passport_expiry, relation, mobility, dietary) values ($1, $2, (select coalesce(max(position), 0) + 1 from travel.booking_travelers where booking_id = $2), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)', [m.agency.id, b.id, ...v]);
  if (id && f.opt('visa_status')) await d.val('select travel.set_visa($1, $2, $3, $4)', [[id], f.str('visa_status'), f.opt('visa_ref'), m.uid]);
  return m.t('Saved', 'تم الحفظ');
});
export const removeTraveler = action('bookings', async (d, f, m) => { const b = await mine(d, m, f.uuid('booking')); await d.q('delete from travel.booking_travelers where id = $1 and booking_id = $2 and not is_lead', [f.uuid('id'), b.id]); return m.t('Removed', 'حُذف'); });
export const makeInvoice = action('payments', async (d, f, m) => { const b = await mine(d, m, f.uuid('booking')); const r = await d.val<R>('select travel.issue_invoice($1)', [b.id]); return { ok: true, message: m.t(`Invoice ${r.number}`, `فاتورة ${r.number}`), data: r }; });
export const newSpecial = action('bookings', async (d, f, m) => {
  const booking = f.uuid('booking'); const cu = booking ? (await mine(d, m, booking)).customer_id : f.uuid('customer_id'); if (!cu) say(m.t('Choose the customer.', 'اختر العميل.'));
  const r = await d.val<R>(`select travel.add_special($1, $2, 'staff')`, [m.agency.id, JSON.stringify({ customer_id: cu, booking_id: booking, category: f.str('category'), request: f.str('request'), budget: f.opt('budget'), currency: f.opt('currency') })]); if (!r.ok) say(m.t('Write the request.', 'اكتب الطلب.'));
  return r.already_noted ? m.t('It was noted before', 'مسجل من قبل') : m.t('Noted. It is not promised to the customer until someone confirms it.', 'سُجّل. لا يُعد العميل به قبل التأكيد.');
});
export const answerSpecial = action('bookings', async (d, f, m) => {
  if (!(await d.one('select 1 from travel.special_requests where id = $1', [f.uuid('id')]))) say(m.t('That request is not here.', 'هذا الطلب غير موجود.'));
  await d.val(`select travel.answer_special($1, $2, $3, $4, 'staff')`, [f.uuid('id'), f.str('status'), f.str('answer'), m.uid]); later();
  return ['confirmed', 'declined'].includes(f.str('status')) ? m.t('Saved. The customer is told.', 'تم الحفظ وسيُبلغ العميل.') : m.t('Saved', 'تم الحفظ');
});

// ---- documents -------------------------------------------------------------------------------------------
export const uploadDoc = job('documents', async (f, m) => {
  const files = f.all('file').length ? (f as Fields).all('file') : []; const file = f.file('file'); if (!file || !files.length) return say(m.t('Choose a file.', 'اختر ملفاً.'));
  const x = await fromForm(file); const out = f.str('direction') === 'out'; const booking = f.uuid('booking'); let kind = f.opt('kind'); let extracted: Record<string, unknown> = {}, warnings: string[] = [];
  const saved = await m.db((d) => store(d, m.agency.id, x)); if ('error' in saved) return say(saved.error === 'size' ? m.t('The file is larger than 4 MB.', 'الملف أكبر من 4 ميجابايت.') : m.t('Only pictures and PDFs are accepted.', 'يُقبل فقط الصور وملفات PDF.'));
  if (!out && aiOn()) { try { const r = await readPicture(m.agency.id, null, { name: saved.name, mime: saved.mime, data: x.data }); kind = kind ?? (r.kind === 'not_a_document' ? 'other' : r.kind); extracted = r.extracted; warnings = r.warnings; } catch { warnings = ['not_read']; } } else if (!out) warnings = ['not_read'];
  return m.db(async (d) => {
    if (out) { const b = await mine(d, m, booking); await d.q(`insert into travel.documents (agency_id, customer_id, booking_id, traveler_id, kind, direction, file_id, status, shared, checked_by, checked_at) values ($1, $2, $3, $4, $5, 'out', $6, 'verified', $7, $8, now())`, [m.agency.id, b.customer_id, b.id, f.uuid('traveler_id'), kind ?? 'voucher', saved.id, f.bool('shared'), m.uid]); return m.t('Filed. It is on the customer’s trip page.', 'حُفظ وأصبح في صفحة رحلة العميل.'); }
    const r = await d.val<R>('select travel.file_document($1, $2)', [m.agency.id, JSON.stringify({ booking_id: booking, customer_id: f.uuid('customer_id'), traveler_id: f.uuid('traveler_id'), kind: kind ?? 'other', file_id: saved.id, extracted, warnings })]);
    return r.traveler ? m.t(`Filed under ${r.traveler}`, `حُفظ باسم ${r.traveler}`) : m.t('Filed', 'تم الحفظ');
  });
});
export const checkDoc = action('documents', async (d, f, m) => {
  const id = f.uuid('id'), ok = f.str('ok') === 'true' || f.str('ok') === '1'; const doc = await d.one<{ id: string; kind: string }>('select id, kind from travel.documents where id = $1', [id]); if (!doc) return say(m.t('That document is not here.', 'هذا المستند غير موجود.')); if (!ok && !f.str('reason')) say(m.t('Say what is wrong, so the customer can send a better one.', 'اكتب السبب ليرسل العميل نسخة أفضل.'));
  if (ok && f.str('full_name')) {   // the person compared them: what they typed is what is kept
    const x = { full_name: f.str('full_name'), number: f.str('number').toUpperCase().replace(/\s/g, ''), birth_date: f.date('birth_date'), expiry_date: f.date('expiry_date'), nationality: f.str('nationality') };
    await d.q('update travel.documents set extracted = extracted || $2::jsonb, traveler_id = coalesce($3, traveler_id) where id = $1', [id, JSON.stringify(x), f.uuid('traveler_id')]);
    if (doc.kind === 'passport') await d.q(`update travel.booking_travelers t set full_name = $2, passport_no = nullif($3, ''), birth_date = $4, passport_expiry = $5, nationality = nullif($6, '') from travel.documents x where x.id = $1 and t.id = x.traveler_id`, [id, x.full_name, x.number, x.birth_date, x.expiry_date, x.nationality]);
  }
  await d.val('select travel.check_document($1, $2, $3, $4)', [id, ok, f.str('reason'), m.uid]); later(); return ok ? m.t('Verified', 'تمت المراجعة') : m.t('Rejected. The customer is asked for a new one.', 'رُفض وسيُطلب من العميل نسخة جديدة.');
});
export const shareDoc = action('documents', async (d, f, m) => { await d.q('update travel.documents set shared = $2 where id = $1', [f.uuid('id'), f.bool('shared')]); return m.t('Saved', 'تم الحفظ'); });
export const removeDoc = action('documents', async (d, f, m) => { const x = await d.one<{ file_id: string | null }>('delete from travel.documents where id = $1 returning file_id', [f.uuid('id')]); if (x?.file_id) await d.q('delete from travel.files where id = $1', [x.file_id]); await audit(d, m, 'delete', 'document', f.uuid('id')); return m.t('Deleted for good', 'حُذف نهائياً'); });

// ---- money ------------------------------------------------------------------------------------------------
export const recordPayment = action('payments', async (d, f, m) => {
  const b = await mine(d, m, f.uuid('booking')); const dir = f.opt('direction') ?? 'in'; let proof: string | null = null; const file = f.file('proof');
  if (file) { const s = await store(d, m.agency.id, await fromForm(file)); if ('error' in s) say(m.t('The proof must be a picture or a PDF up to 4 MB.', 'الإثبات يجب أن يكون صورة أو PDF حتى 4 ميجابايت.')); else proof = s.id; }
  const r = await d.val<R>('select travel.record_payment($1, $2, $3)', [m.agency.id, JSON.stringify({ booking_id: b.id, amount: f.num('amount'), currency: f.opt('currency'), direction: dir, method: f.opt('method'), reference: f.str('reference'), note: f.str('note'), proof_file_id: proof, supplier_id: dir === 'out' ? f.uuid('supplier_id') : null, paid_at: f.date('paid_at') }), m.uid]);
  if (!r.ok) say(reason(r, m.t)); later(); return dir === 'in' ? m.t('Payment recorded', 'سُجّلت الدفعة') : dir === 'refund' ? m.t('Refund recorded', 'سُجّل الاسترداد') : m.t('Supplier payment recorded', 'سُجّلت دفعة المورد');
});
export const checkPayment = action('payments', async (d, f, m) => {
  if (!(await d.one('select 1 from travel.payments where id = $1', [f.uuid('id')]))) say(m.t('That payment is not here.', 'هذه الدفعة غير موجودة.')); const ok = f.str('ok') === 'true';
  const r = await d.val<R>('select travel.check_payment($1, $2, $3, $4, $5)', [f.uuid('id'), ok, f.str('reason'), m.uid, f.num('amount')]); if (!r.ok) say(reason(r, m.t)); later(); return ok ? m.t('Money received', 'تم تأكيد الاستلام') : m.t('Rejected. The customer is told why.', 'رُفضت وسيُبلغ العميل بالسبب.');
});
export const payLink = job('payments', async (f, m) => {
  const x = await m.db(async (d) => { const b = await mine(d, m, f.uuid('booking')); const amount = f.num('amount'); if (!amount || amount <= 0) say(reason({ reason: 'bad_amount' }, m.t));
    const c = await d.one<{ config: Record<string, any>; secret: string | null }>(`select config, secret from travel.connectors where kind = 'paymob' and active limit 1`); if (!c?.secret) return say(m.t('Add your Paymob keys first, in Integrations.', 'أضف مفاتيح Paymob أولاً من صفحة الربط.'));
    const egp = await d.val<number | null>(`select travel.fx($1, $2, 'EGP')`, [m.agency.id, b.currency]); if (!egp) return say(reason({ reason: 'no_exchange_rate' }, m.t));
    const cu = await d.one<{ name: string; phone: string | null; email: string | null }>('select name, phone, email from travel.customers where id = $1', [b.customer_id]); return { b, amount: amount!, c, egp, cu, base: await d.val<string>(`select travel.link('')`) }; });
  const egp = Math.round(x.amount * x.egp * 100) / 100; const keys = JSON.parse(unsealText(x.c.secret) || '{}') as { secret_key?: string }; const [first, ...rest] = (x.cu?.name || 'Customer').split(/\s+/); const ref = `${x.b.number}-${Date.now().toString(36)}`;
  const p = { ok: true, ref, order_no: x.b.number, amount: egp, amount_cents: Math.round(egp * 100), currency: 'EGP', secret_key: keys.secret_key ?? '', public_key: String(x.c.config.public_key ?? ''), integration_ids: (x.c.config.integration_ids ?? []).map(Number), expiration: 259200, billing: { first_name: first, last_name: rest.join(' ') || first, phone_number: x.cu?.phone ?? '+20', email: x.cu?.email ?? 'na@example.com' }, items: [{ name: x.b.number, amount: Math.round(egp * 100), quantity: 1 }], notification_url: `${x.base}/api/pay/paymob`, redirection_url: `${x.base}/t/${x.b.token}`, short_url: null } as Prepared;
  let made; try { made = await createIntention(p); } catch (e) { return say(m.t(`Paymob refused: ${(e as Error).message}`, `رفض Paymob الطلب: ${(e as Error).message}`)); }
  return m.db(async (d) => { const r = await d.val<R>('select travel.record_payment($1, $2, $3)', [m.agency.id, JSON.stringify({ booking_id: x.b.id, amount: egp, currency: 'EGP', method: 'paymob', status: 'link_sent', provider_ref: ref, pay_url: made.url }), m.uid]); if (!r.ok) say(reason(r, m.t));
    const conv = await d.val<string | null>('select coalesce(conversation_id, travel.latest_conversation(customer_id)) from travel.bookings where id = $1', [x.b.id]);
    if (f.bool('send') && conv) { await d.val('select travel.staff_send($1, $2, $3)', [conv, m.t(`Here is your payment link for ${x.b.number}, ${egp} EGP:\n${made.url}`, `رابط الدفع لحجز ${x.b.number} بمبلغ ${egp} جنيه:\n${made.url}`), m.uid]); later(); return m.t('Payment link sent in the chat', 'أُرسل رابط الدفع في المحادثة'); }
    return m.t('Payment link ready: copy it from the payments list', 'رابط الدفع جاهز: انسخه من قائمة الدفعات'); });
});
export const voidPayment = action('payments', async (d, f, m) => { const r = await d.q(`update travel.payments set status = 'void', note = concat_ws(' ', nullif(note, ''), $2) where id = $1 and status in ('link_sent', 'to_check') returning id`, [f.uuid('id'), 'void']); if (!r.length) say(m.t('A received payment is not deleted. Record a refund instead.', 'الدفعة المستلمة لا تُحذف. سجّل استرداداً بدلاً منها.')); return m.t('Cancelled', 'أُلغيت'); });
