'use server';
import { randomBytes } from 'node:crypto';
import { after } from 'next/server';
import { action, say, audit } from '@/lib/action';
import { pingOutbox } from '@/lib/engine';
type R = Record<string, any>;
const later = () => after(() => pingOutbox());

// ---- suppliers ---------------------------------------------------------------------------------------------
export const saveSupplier = action('suppliers', async (d, f, m) => {
  const id = f.uuid('id'); const name = f.str('name').slice(0, 160); if (!name) say(m.t('Write the supplier’s name.', 'اكتب اسم المورد.')); const phone = async (k: string) => (f.str(k) ? await d.val<string | null>('select travel.phone($1)', [f.str(k)]) ?? f.str(k) : '');
  const v = [name, f.str('kind') || 'other', f.str('contact_name'), await phone('phone'), await phone('whatsapp'), f.str('email'), f.str('country').toUpperCase(), f.str('city'), f.str('payment_terms'), f.int('payment_days', 0), f.str('cancellation_terms'), f.str('contract_ref'), f.date('contract_until'), f.str('notes')];
  if (id) await d.q('update travel.suppliers set name = $2, kind = $3, contact_name = $4, phone = $5, whatsapp = $6, email = $7, country = $8, city = $9, payment_terms = $10, payment_days = $11, cancellation_terms = $12, contract_ref = $13, contract_until = $14, notes = $15 where id = $1', [id, ...v]);
  const nid = id ?? await d.val<string>('insert into travel.suppliers (agency_id, name, kind, contact_name, phone, whatsapp, email, country, city, payment_terms, payment_days, cancellation_terms, contract_ref, contract_until, notes) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning id', [m.agency.id, ...v]);
  await audit(d, m, id ? 'update' : 'create', 'supplier', nid); return { ok: true, message: m.t('Saved', 'تم الحفظ'), go: id ? undefined : `/suppliers/${nid}` };
});
export const setSupplierActive = action('suppliers', async (d, f, m) => { await d.q('update travel.suppliers set active = $2 where id = $1', [f.uuid('id'), f.bool('active')]); return f.bool('active') ? m.t('Back in use', 'أُعيد تفعيله') : m.t('Archived. Past bookings keep the name.', 'أُرشف، وتحتفظ الحجوزات السابقة باسمه.'); });
export const newPortalLink = action('suppliers', async (d, f, m) => { await d.q('update travel.suppliers set portal_token = $2 where id = $1', [f.uuid('id'), randomBytes(18).toString('base64url')]); await audit(d, m, 'rotate_link', 'supplier', f.uuid('id')); return m.t('New link made. The old one stopped working.', 'أُنشئ رابط جديد وتوقف القديم.'); });
/** a supplier told us on the phone: the same answer as their page gives */
export const answerForSupplier = action('bookings', async (d, f, m) => {
  const r0 = await d.one<{ token: string; item_ids: string[] }>('select token, item_ids from travel.supplier_requests where id = $1', [f.uuid('id')]); if (!r0) return say(m.t('That request is not here.', 'هذا الطلب غير موجود.')); const ok = f.str('answer') === 'yes';
  const r = await d.val<R>('select travel.supplier_answer($1, $2, $3, $4, $5)', [r0.token, JSON.stringify({ items: Object.fromEntries(r0.item_ids.map((id) => [id, ok ? 'confirmed' : 'declined'])) }), f.str('ref'), f.str('note'), 'staff']); if (!r?.ok) say(m.t('It was answered already.', 'تم الرد عليه من قبل.')); later(); return ok ? m.t('Confirmed on the booking', 'تأكد في الحجز') : m.t('Marked as refused. A task is open to find another.', 'سُجّل الرفض وفُتحت مهمة لإيجاد بديل.');
});

// ---- tasks ---------------------------------------------------------------------------------------------------
export const saveTask = action(null, async (d, f, m) => {
  const id = f.num('id'); const title = f.str('title').slice(0, 200); if (!title) say(m.t('Write what has to be done.', 'اكتب المطلوب.')); const who = f.uuid('assignee_id'); const due = f.str('due') ? await d.val<string>('select ($1::timestamp at time zone $2)', [f.str('due'), m.agency.timezone]) : null; const pr = ['low', 'normal', 'high', 'urgent'].includes(f.str('priority')) ? f.str('priority') : 'normal';
  if (id) await d.q('update travel.tasks set title = $2, details = $3, priority = $4, assignee_id = $5, due_at = $6 where id = $1', [id, title, f.str('details'), pr, who, due]);
  else { const tid = await d.val<number>(`insert into travel.tasks (agency_id, kind, title, details, priority, assignee_id, due_at, created_by, creator_id, customer_id, booking_id) values ($1, 'other', $2, $3, $4, $5, $6, 'staff', $7, $8, $9) returning id`, [m.agency.id, title, f.str('details'), pr, who ?? m.uid, due, m.uid, f.uuid('customer_id'), f.uuid('booking')]); if (who && who !== m.uid) await d.val(`select travel.notify_team($1, 'task', $2, $3, $4)`, [m.agency.id, title, `/tasks?id=${tid}`, who]); }
  return m.t('Saved', 'تم الحفظ');
});
export const finishTask = action(null, async (d, f, m) => { const done = f.str('done') !== 'false'; await d.q(`update travel.tasks set status = case when $2 then 'done' else 'open' end, done_at = case when $2 then now() end, done_by = case when $2 then $3::uuid end where id = $1`, [f.num('id'), done, m.uid]); return done ? m.t('Done', 'تمت') : m.t('Open again', 'أُعيد فتحها'); });
export const takeTask = action(null, async (d, f, m) => { await d.q('update travel.tasks set assignee_id = $2 where id = $1', [f.num('id'), f.uuid('to') ?? m.uid]); return m.t('Saved', 'تم الحفظ'); });

// ---- notifications ---------------------------------------------------------------------------------------------
export const readAll = action(null, async (d, _f, m) => { await d.q('update travel.notifications set read_at = now() where read_at is null and (user_id is null or user_id = $1)', [m.uid]); return m.t('All read', 'قُرئ الكل'); });
