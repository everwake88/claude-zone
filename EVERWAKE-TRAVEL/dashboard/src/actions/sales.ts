'use server';
import { after } from 'next/server';
import { action, audit, job, say, type Fields } from '@/lib/action';
import type { Db } from '@/lib/db';
import type { Me } from '@/lib/auth';
import { ask, S } from '@/lib/ai';
import { pingOutbox } from '@/lib/engine';
import { reason } from '@/lib/reasons';

const STAGES = ['new', 'collecting', 'options', 'quoted', 'negotiating', 'won', 'lost'];
/** the chosen customer, or a new one from the name and phone typed in the form */
async function customerOf(d: Db, f: Fields, m: Me): Promise<string> {
  const id = f.uuid('customer_id'); if (id) { if (!(await d.one('select 1 from travel.customers where id = $1', [id]))) say(m.t('That customer is not here.', 'هذا العميل غير موجود.')); return id; }
  const name = f.str('customer_name'), tel = f.str('customer_phone'); if (!name) return say(m.t('Choose the customer, or type a name for a new one.', 'اختر العميل أو اكتب اسم عميل جديد.'));
  const phone = tel ? await d.val<string | null>('select travel.phone($1)', [tel]) : null; if (tel && !phone) say(m.t('That phone number does not look right.', 'رقم التليفون غير صحيح.'));
  const old = phone ? await d.one<{ id: string }>('select id from travel.customers where phone = $1 and merged_into is null', [phone]) : null; if (old) return old.id;
  const r = await d.one<{ id: string }>(`insert into travel.customers (agency_id, name, name_given, phone, lang, owner_id) values ($1, $2, true, $3, $4, $5) returning id`, [m.agency.id, name.slice(0, 120), phone, /[\u0600-\u06FF]/.test(name) ? 'ar' : 'en', m.uid]);
  if (phone) await d.q(`insert into travel.customer_identities (agency_id, customer_id, kind, value) values ($1, $2, 'phone', $3) on conflict do nothing`, [m.agency.id, r!.id, phone]);
  return r!.id;
}
export const saveLead = action('sales', async (d, f, m) => {
  const id = f.uuid('id'); const ages = f.list('child_ages').map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 18);
  const v = [f.opt('trip_type'), f.str('destination').slice(0, 120), f.str('origin').slice(0, 80), f.date('start_date'), f.str('date_note').slice(0, 160), f.num('nights'), f.num('adults'), ages, f.num('rooms'), f.num('budget'), f.opt('budget_currency') ?? m.agency.quote_currency, f.list('needs').slice(0, 15), f.str('notes').slice(0, 2000), f.uuid('assigned_to'), f.str('next_step').slice(0, 200), f.date('next_step_at')];
  let lead = id;
  if (id) await d.q(`update travel.leads set trip_type = $2, destination = $3, destination_id = coalesce(travel.find_destination(agency_id, $3), destination_id), origin = $4, start_date = $5, date_note = $6, nights = $7, adults = $8, child_ages = $9, rooms = $10, budget = $11, budget_currency = $12, needs = $13, notes = $14, assigned_to = $15, next_step = $16, next_step_at = $17, updated_at = now() where id = $1`, [id, ...v]);
  else {
    const cu = await customerOf(d, f, m);
    lead = (await d.one<{ id: string }>(`insert into travel.leads (agency_id, customer_id, conversation_id, source, stage, created_by, trip_type, destination, destination_id, origin, start_date, date_note, nights, adults, child_ages, rooms, budget, budget_currency, needs, notes, assigned_to, next_step, next_step_at)
      values ($1, $2, travel.latest_conversation($2), 'staff', 'collecting', 'staff', $3, $4, travel.find_destination($1, $4), $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, coalesce($16, $19::uuid), $17, $18) returning id`, [m.agency.id, cu, ...v, m.uid]))!.id;
    await d.val('select travel.log_event($1, $2, $3, $4, $5, $6)', [m.agency.id, 'lead_created', 'staff', v[1] || 'new trip', JSON.stringify({ customer_id: cu, lead_id: lead }), m.uid]);
  }
  await d.q(`update travel.leads set title = coalesce(nullif(concat_ws(' · ', nullif(destination, ''), nullif(trip_type, ''), case when start_date is not null then to_char(start_date, 'Mon YYYY') end), ''), title) where id = $1`, [lead]);
  await d.val('select travel.score_lead($1)', [lead]); await d.val(`select travel.queue_sync($1, 'lead', $2)`, [m.agency.id, lead]);
  return m.t('Saved', 'تم الحفظ');
});
export const moveLead = action('sales', async (d, f, m) => {
  const stage = f.str('stage'); if (!STAGES.includes(stage)) say(m.t('Choose a stage.', 'اختر مرحلة.'));
  if (stage === 'won') say(m.t('A lead is won by booking it: accept the offer as a booking.', 'يُعتبر الطلب ناجحاً عند الحجز: حوّل العرض إلى حجز.'));
  const r = await d.q(`update travel.leads set stage = $2, lost_reason = case when $2 = 'lost' then $3 end, closed_at = case when $2 = 'lost' then now() end, updated_at = now() where id = $1 and stage <> 'won' returning id`, [f.uuid('id'), stage, f.opt('reason') ?? 'not_said']);
  if (!r.length) say(m.t('This one is already booked.', 'هذا الطلب تم حجزه بالفعل.'));
  await d.val('select travel.score_lead($1)', [f.uuid('id')]); await d.val(`select travel.queue_sync($1, 'lead', $2)`, [m.agency.id, f.uuid('id')]);
  return m.t('Moved', 'تم النقل');
});
export const createOffer = action('sales', async (d, f, m) => {
  const p = f.json<Record<string, unknown>>('offer', {}); const cu = await customerOf(d, f, m);
  const conv = (await d.val<string | null>('select travel.latest_conversation($1)', [cu])) ?? null;
  const lead = f.uuid('lead_id') ?? (await d.val<string | null>(`select id from travel.leads where customer_id = $1 and stage not in ('won', 'lost') order by updated_at desc limit 1`, [cu]));
  const r = await d.val<{ ok: boolean; quote_id: string; reason?: string }>('select travel.create_quote($1, $2, $3, $4)', [m.agency.id, JSON.stringify({ ...p, customer_id: cu, conversation_id: conv, lead_id: lead }), 'staff', m.uid]);
  if (!r.ok) say(reason(r, m.t));
  return { ok: true, message: m.t('Offer ready. Check it, then send it.', 'العرض جاهز. راجعه ثم أرسله.'), go: `/offers/${r.quote_id}` };
});
export const discountOffer = action('sales', async (d, f, m) => {
  const own = await d.one('select 1 from travel.quotes where id = $1', [f.uuid('id')]); if (!own) say(m.t('That offer is not here.', 'هذا العرض غير موجود.'));
  const r = await d.val<{ ok: boolean; reason?: string; lowest?: number; currency?: string; new_total?: number }>('select travel.ask_discount($1, $2, $3, $4, $5)', [f.uuid('id'), f.num('total'), f.str('reason'), m.uid, m.can('discount') && f.bool('override')]);
  if (!r.ok && r.reason === 'below_minimum_margin') say(m.can('discount') ? m.t(`That is below the agency's minimum margin. The lowest is ${r.lowest} ${r.currency}. Tick "approve below the minimum" to allow it anyway.`, `هذا أقل من الحد الأدنى للربح. أقل سعر ${r.lowest} ${r.currency}. فعّل "الموافقة على أقل من الحد" للسماح به.`) : m.t(`That is below the agency's minimum margin. The lowest you can give is ${r.lowest} ${r.currency}. A manager can approve less.`, `هذا أقل من الحد الأدنى للربح. أقل سعر يمكنك منحه ${r.lowest} ${r.currency}. يمكن للمدير الموافقة على أقل.`));
  if (!r.ok) say(reason(r, m.t));
  return m.t(`New price: ${r.new_total} ${r.currency}`, `السعر الجديد: ${r.new_total} ${r.currency}`);
});
export const sendOffer = action('sales', async (d, f, m) => {
  const q = await d.one<{ id: string; conv: string | null; customer_id: string; reach: boolean; lang: string; url: string; title: string; status: string; name: string }>(`select q.id, coalesce(q.conversation_id, travel.latest_conversation(q.customer_id)) as conv, q.customer_id, travel.can_write(q.customer_id) as reach, q.lang, travel.link('/q/' || q.token) as url, q.title, q.status, (select name from travel.customers where id = q.customer_id) as name from travel.quotes q where q.id = $1`, [f.uuid('id')]);
  if (!q) return say(m.t('That offer is not here.', 'هذا العرض غير موجود.')); if (!['draft', 'sent', 'viewed'].includes(q.status)) say(reason({ reason: 'quote_is_closed' }, m.t));
  if (f.bool('mark') || !q.reach) { await d.val('select travel.quote_sent($1, $2, $3)', [q.id, 'staff', m.uid]); return m.t('Marked as sent', 'سُجّل كمُرسل'); }
  const text = f.str('text'); if (!text) say(m.t('Write a message first.', 'اكتب الرسالة أولاً.'));
  const conv = q.conv ?? (await d.val<string>('select travel.open_chat($1)', [q.customer_id]));
  await d.val('select travel.staff_send($1, $2, $3)', [conv, text.includes(q.url) ? text : `${text}\n${q.url}`, m.uid]); after(() => pingOutbox());
  return m.t('Sent in the chat', 'أُرسل في المحادثة');
});
export const bookOffer = action('sales', async (d, f, m) => {
  if (!(await d.one('select 1 from travel.quotes where id = $1', [f.uuid('id')]))) say(m.t('That offer is not here.', 'هذا العرض غير موجود.'));
  const r = await d.val<{ ok: boolean; reason?: string; booking_id: string; number: string }>('select travel.book_quote($1, $2, $3, $4)', [f.uuid('id'), 'staff', m.uid, f.all('option')]);
  if (!r.ok) say(reason(r, m.t)); await audit(d, m, 'book', 'quote', f.uuid('id'), { booking: r.number });
  return { ok: true, message: m.t(`Booking ${r.number} is open. Ask the suppliers next.`, `فُتح الحجز ${r.number}. الخطوة التالية: طلب التأكيد من الموردين.`), go: `/bookings/${r.booking_id}` };
});
export const closeOffer = action('sales', async (d, f, m) => { await d.q(`update travel.quotes set status = 'declined', decided_at = now(), decline_reason = $2 where id = $1 and status in ('draft', 'sent', 'viewed', 'expired')`, [f.uuid('id'), f.str('reason') || null]); return m.t('Offer closed', 'أُغلق العرض'); });
export const saveOfferText = action('sales', async (d, f, m) => {
  await d.q(`update travel.quotes set title = $2, note = $3, itinerary = $4 where id = $1 and status in ('draft', 'sent', 'viewed')`, [f.uuid('id'), f.str('title').slice(0, 200), f.str('note').slice(0, 3000), JSON.stringify(f.json<{ day: number; title: string; items: string[] }[]>('itinerary', []).slice(0, 60))]);
  return m.t('Saved', 'تم الحفظ');
});

// ---- "4 days in Hurghada for a couple, up to 40,000 EGP" → a draft from the agency's own catalog -------------------------
type Wish = { destination: string | null; origin: string | null; start_date: string | null; nights: number | null; adults: number | null; child_ages: number[]; rooms: number | null; budget: number | null; budget_currency: string | null; min_stars: number | null; features: string[]; want_flight: boolean; want_transfer: boolean; activities: boolean; trip_type: string | null; extras: string[]; title: string };
export const draftOffer = job('sales', async (f, m) => {
  const words = f.str('words').slice(0, 1500); if (words.length < 6) say(m.t('Say what the trip is, in one sentence.', 'اكتب وصف الرحلة في جملة.'));
  const today = await m.db((d) => d.val<string>('select travel.today($1)', [m.agency.id])); const party = f.json<{ adults?: number; ages?: number[]; start?: string; currency?: string }>('party', {});
  const wish = await ask<Wish>({ agency: m.agency.id, step: 'draft_offer', effort: 'low', schema: { name: 'wish', schema: S.obj({ destination: S.strN('City or country in English'), origin: S.strN('Departure city in English'), start_date: S.strN('YYYY-MM-DD, null if no date is given'), nights: S.int('Nights; "4 days" is 3 nights'), adults: S.int(), child_ages: S.arr(S.int()), rooms: S.int(), budget: S.num('Total budget'), budget_currency: S.strN(), min_stars: S.int(), features: S.arr(S.en(['private_beach', 'beach', 'pool', 'spa', 'kids_club', 'aquapark', 'wheelchair', 'halal_food', 'near_haram', 'adults_only'])), want_flight: S.bool(), want_transfer: S.bool('True unless they say they have a car'), activities: S.bool('They ask for tours, trips or things to do'), trip_type: S.strN(), extras: S.arr(S.str(), 'Other wishes, e.g. room decoration, cake, late checkout'), title: S.str(`A short title for the offer in ${f.str('lang') === 'en' ? 'English' : 'Arabic'}`) }) },
    instructions: `You read a travel agent's note and return what the trip needs. Today is ${today}. Never invent a budget or a date.`, input: [{ type: 'text', text: words }] });
  const start = wish.start_date ?? party.start ?? null, nights = wish.nights ?? 4, adults = wish.adults ?? party.adults ?? 2, ages = wish.child_ages?.filter((x) => x != null) ?? party.ages ?? [], cur = (wish.budget_currency ?? party.currency ?? m.agency.quote_currency).toUpperCase();
  if (!wish.destination) return say(m.t('Say where the trip goes.', 'اكتب وجهة الرحلة.')); if (!start) return say(m.t('Add the travel date, in the sentence or in the form.', 'أضف تاريخ السفر، في الجملة أو في النموذج.'));
  const back = new Date(`${start}T12:00:00Z`); back.setUTCDate(back.getUTCDate() + nights); const end = back.toISOString().slice(0, 10);
  type Any = Record<string, any>;   // search results: their shape is the database's
  const got = await m.db(async (d) => {
    const run = (fn: string, a: Any) => d.val<Any>(`select travel.${fn}($1, $2, true)`, [m.agency.id, JSON.stringify(a)]).catch(() => ({ ok: false } as Any));
    const base = { destination: wish.destination, adults, child_ages: ages, currency: cur };
    let hotels = await run('search_hotels', { ...base, check_in: start, nights, rooms: wish.rooms, min_stars: wish.min_stars, features: wish.features, limit: 5 });
    if (!hotels.hotels?.length) hotels = await run('search_hotels', { ...base, check_in: start, nights, rooms: wish.rooms, limit: 5 });
    return { hotels, flights: wish.want_flight ? await run('search_flights', { ...base, origin: wish.origin ?? 'Cairo', date: start, return_date: end, flex_days: 1 }) : null, services: await run('search_services', { ...base, date: start, limit: 24 }) };
  });
  const menu: Record<string, Any> = {}; let k = 0; const put = (p: string, spec: Any, show: Any) => { const id = `${p}${++k}`; menu[id] = spec; return { id, ...show }; };
  const hotels = (got.hotels.hotels ?? []).flatMap((h: Any) => (h.options ?? []).slice(0, 4).map((o: Any) => put('H', { kind: 'hotel', product_id: o.product_id, room_type_id: o.room_type_id, meal_plan: o.meal_plan, check_in: start, nights, rooms: wish.rooms ?? undefined }, { hotel: h.hotel, stars: h.stars, has: h.has, about: h.about, room: o.room, view: o.view, meals: o.meal_plan, price: o.price })));
  const fl = (x: Any) => put('F', { kind: 'flight', fare_id: x.fare_id }, { flight: x.title, departs: x.departs, arrives: x.arrives, stops: x.stops, price: x.price });
  const out = (got.flights?.outbound ?? []).slice(0, 4).map(fl), inn = (got.flights?.return ?? got.flights?.inbound ?? []).slice(0, 4).map(fl);
  const services = (got.services.services ?? []).map((s: Any) => put('S', { kind: s.kind, product_id: s.product_id, date: start }, { kind: s.kind, name: s.name, about: s.about, price: s.price }));
  if (!hotels.length && !services.length) return say(m.t(`There is nothing on file for ${wish.destination} on these dates.`, `لا توجد خدمات مسجلة لوجهة ${wish.destination} في هذه التواريخ.`));
  const plan = await ask<{ lines: { id: string; day: number; optional: boolean }[]; note: string; itinerary: { day: number; title: string; items: string[] }[]; missing: string[] }>({ agency: m.agency.id, step: 'draft_offer', effort: 'medium', schema: { name: 'plan', schema: S.obj({ lines: S.arr(S.obj({ id: S.str('One of the ids given'), day: S.int('Day of the trip, 1 is the first'), optional: S.bool('True for a nice extra the customer can add') })), note: S.str('Two or three warm sentences to the customer about why this trip suits them'), itinerary: S.arr(S.obj({ day: S.int(), title: S.str(), items: S.arr(S.str()) })), missing: S.arr(S.str(), 'Things they asked for that are not in the lists') }) },
    instructions: `You put together a trip from the lists given, for a travel agency's offer. Use only ids from the lists. One hotel option for the whole stay, one outbound and one return flight when flights are listed, transfers both ways when they exist (use the same transfer on the first and last day if it is one way), and activities on sensible days when they asked for things to do. Keep the required lines within the budget when there is one; put nice extras as optional. Write the note and the itinerary in ${f.str('lang') === 'en' ? 'English' : 'clear Arabic with a light Egyptian tone'}, with only what the lines contain, and no prices in them.`,
    input: [{ type: 'text', text: JSON.stringify({ asked: words, trip: { start, end, nights, adults, child_ages: ages, budget: wish.budget, currency: cur }, hotels, outbound: out, return: inn, services }) }] });
  const at = (day: number) => { const x = new Date(`${start}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + Math.max(0, Math.min(nights, day - 1))); return x.toISOString().slice(0, 10); };
  const items = plan.lines.filter((l) => menu[l.id]).map((l) => { const s = menu[l.id]; return { ...s, ...('date' in s ? { date: at(l.day) } : {}), optional: l.optional }; });
  return { ok: true, data: { title: wish.title, items, note: plan.note, itinerary: plan.itinerary, missing: plan.missing, start, nights, adults, ages, rooms: wish.rooms, currency: cur, budget: wish.budget, destination: wish.destination } };
});
