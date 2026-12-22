'use server';
import { after } from 'next/server';
import { action, audit, say } from '@/lib/action';
import { pingOutbox } from '@/lib/engine';

export const saveCustomer = action('customers', async (d, f, m) => {
  const id = f.uuid('id'), name = f.str('name').slice(0, 120); if (!name) say(m.t('Write the name.', 'اكتب الاسم.'));
  const phone = f.str('phone') ? await d.val<string | null>('select travel.phone($1)', [f.str('phone')]) : null; if (f.str('phone') && !phone) say(m.t('That phone number does not look right. Write it with the country code.', 'رقم التليفون غير صحيح. اكتبه بكود الدولة.'));
  const twin = phone ? await d.one<{ id: string; name: string }>('select id, name from travel.customers where phone = $1 and merged_into is null and id is distinct from $2', [phone, id]) : null;
  if (twin) say(m.t(`That number already belongs to ${twin.name || 'another customer'}.`, `هذا الرقم مسجل باسم ${twin.name || 'عميل آخر'}.`));
  const v = [name, phone, f.opt('email')?.toLowerCase() ?? null, f.opt('nationality'), f.opt('city'), f.str('lang') === 'en' ? 'en' : 'ar', f.opt('kind') ?? 'customer', f.list('tags').slice(0, 20), f.uuid('owner_id'), f.bool('opted_out')]; let cu = id;
  if (id) await d.q('update travel.customers set name = $2, name_given = true, phone = $3, email = $4, nationality = $5, city = coalesce($6, city), lang = $7, kind = $8, tags = $9, owner_id = $10, opted_out = $11 where id = $1', [id, ...v]);
  else cu = (await d.one<{ id: string }>('insert into travel.customers (agency_id, name, name_given, phone, email, nationality, city, lang, kind, tags, owner_id, opted_out) values ($1, $2, true, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id', [m.agency.id, ...v]))!.id;
  if (phone) await d.q(`insert into travel.customer_identities (agency_id, customer_id, kind, value) values ($1, $2, 'phone', $3) on conflict do nothing`, [m.agency.id, cu, phone]);
  await audit(d, m, id ? 'edit' : 'create', 'customer', cu); await d.val(`select travel.queue_sync($1, 'customer', $2)`, [m.agency.id, cu]);
  return id ? m.t('Saved', 'تم الحفظ') : { ok: true, message: m.t('Customer added', 'أُضيف العميل'), go: `/customers/${cu}` };
});
export const mergeInto = action('customers', async (d, f, m) => {
  const keep = f.uuid('keep'), gone = f.uuid('merge'); const both = await d.q('select id from travel.customers where id = any ($1) and merged_into is null', [[keep, gone]]);
  if (both.length !== 2 || !(await d.val('select travel.merge_customers($1, $2)', [keep, gone]))) say(m.t('Those two cannot be joined.', 'لا يمكن دمج هذين الملفين.'));
  await audit(d, m, 'merge', 'customer', keep, { merged: gone }); return { ok: true, message: m.t('Joined into one profile', 'تم الدمج في ملف واحد'), go: `/customers/${keep}` };
});
export const notSame = action('customers', async (d, f, m) => { await d.q(`update travel.merge_suggestions set status = 'dismissed' where id = $1`, [f.num('id')]); return m.t('Kept apart', 'أُبقي الملفان منفصلين'); });
export const forgetCustomer = action('settings', async (d, f, m) => {
  // a person asked to be forgotten: names, numbers, facts, chats and papers go; bookings and money stay, without a name
  const id = f.uuid('id'); if (!(await d.one('select 1 from travel.customers where id = $1', [id]))) say(m.t('That customer is not here.', 'هذا العميل غير موجود.'));
  if (await d.one(`select 1 from travel.bookings where customer_id = $1 and status not in ('completed', 'cancelled')`, [id])) say(m.t('They have an open booking. Finish or cancel it first.', 'لديه حجز مفتوح. أنهِه أو ألغه أولاً.'));
  await d.q('delete from travel.files where id in (select file_id from travel.documents where customer_id = $1 union select proof_file_id from travel.payments where customer_id = $1)', [id]);
  for (const t of ['documents', 'customer_facts', 'customer_identities', 'customer_notes']) await d.q(`delete from travel.${t} where customer_id = $1`, [id]);
  await d.q(`update travel.messages set text = '', media = null, meta = '{}' where conversation_id in (select id from travel.conversations where customer_id = $1)`, [id]);
  await d.q(`update travel.conversations set summary = '' where customer_id = $1`, [id]); await d.q(`update travel.booking_travelers set full_name = '', passport_no = null, passport_expiry = null, birth_date = null where booking_id in (select id from travel.bookings where customer_id = $1)`, [id]);
  await d.q(`update travel.customers set name = '—', phone = null, email = null, nationality = null, city = null, tags = '{}', opted_out = true where id = $1`, [id]);
  await audit(d, m, 'forget', 'customer', id); return { ok: true, message: m.t('Their personal details are erased', 'حُذفت بياناته الشخصية'), go: '/customers' };
});
export const startChat = action('inbox', async (d, f, m) => {
  const cu = await d.one<{ id: string; phone: string | null; opted_out: boolean }>('select id, phone, opted_out from travel.customers where id = $1', [f.uuid('id')]); if (!cu?.phone) return say(m.t('Add their phone number first.', 'أضف رقم تليفونه أولاً.'));
  const text = f.str('text'); if (!text) say(m.t('Write the message.', 'اكتب الرسالة.'));
  const ch = await d.one<{ id: string }>(`select id from travel.channels where kind = 'whatsapp' and active order by created_at limit 1`); if (!ch) return say(m.t('Connect WhatsApp first, in Integrations.', 'اربط واتساب أولاً من صفحة الربط.'));
  const key = cu.phone.replace(/\D/g, ''); const v = await d.one<{ id: string }>(`insert into travel.conversations (agency_id, customer_id, channel_id, thread_key, reply_to, mode, human_user_id, human_since) values ($1, $2, $3, $4, $4, 'human', $5, now()) on conflict (channel_id, thread_key) do update set customer_id = excluded.customer_id returning id`, [m.agency.id, cu.id, ch.id, key, m.uid]);
  await d.val('select travel.staff_send($1, $2, $3)', [v!.id, text, m.uid]); after(() => pingOutbox()); return { ok: true, message: m.t('Message sent', 'أُرسلت الرسالة'), go: `/inbox?c=${v!.id}` };
});
