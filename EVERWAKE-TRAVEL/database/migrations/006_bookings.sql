-- =====================================================================
-- Everwake Travel · 006 · from "yes" to "welcome home"
--
-- The rule that matters most: accepting an offer is not a confirmed trip.
-- A booking becomes "confirmed" only in booking_refresh(), and only when every
-- service has its supplier's confirmation and the money the agency asks for is in.
-- Nothing else, and nobody's wording, can set it.
-- =====================================================================

-- ---- words sent automatically (each agency can change them: Settings → Messages) -------------------------
create table if not exists travel.default_templates (key text not null, lang text not null check (lang in ('ar', 'en')), body text not null, primary key (key, lang));
insert into travel.default_templates values
 ('booking_received', 'ar', E'استلمنا طلب الحجز رقم {number} ({title}).\nبنراجع التوافر النهائي مع الموردين، وهنبلغ حضرتك بالتأكيد على هنا.\nتفاصيل الرحلة: {link}'),
 ('booking_received', 'en', E'We have received your booking request {number} ({title}).\nWe are checking final availability with our suppliers and will confirm here.\nTrip details: {link}'),
 ('awaiting_payment', 'ar', E'الخدمات في الحجز {number} متاحة ومؤكدة من الموردين.\nلتثبيت الحجز مطلوب {amount}.\nطرق الدفع وتفاصيل الرحلة: {link}'),
 ('awaiting_payment', 'en', E'Our suppliers have confirmed the services in booking {number}.\nTo secure it, {amount} is due.\nHow to pay, and your trip details: {link}'),
 ('payment_received', 'ar', E'استلمنا {amount} للحجز {number}. المتبقي: {balance}.'),
 ('payment_received', 'en', E'We have received {amount} for booking {number}. Remaining: {balance}.'),
 ('payment_rejected', 'ar', E'راجعنا التحويل المرسل للحجز {number} ولم يظهر في حسابنا ({reason}). ممكن التأكد من البيانات وإرسال صورة أوضح؟'),
 ('payment_rejected', 'en', E'We checked the transfer sent for booking {number} and could not match it ({reason}). Could you check the details and send a clearer picture?'),
 ('booking_confirmed', 'ar', E'تم تأكيد حجز حضرتك رقم {number}: {title}.\nكل تفاصيل الرحلة والمستندات في الصفحة دي: {link}'),
 ('booking_confirmed', 'en', E'Your booking {number} is confirmed: {title}.\nAll your trip details and documents are here: {link}'),
 ('booking_cancelled', 'ar', E'تم إلغاء الحجز رقم {number}. لو في أي استفسار فريقنا موجود.'),
 ('booking_cancelled', 'en', E'Booking {number} has been cancelled. Our team is here if you have any questions.'),
 ('documents_issued', 'ar', E'مستندات رحلة {title} جاهزة للتحميل: {link}'),
 ('documents_issued', 'en', E'The documents for {title} are ready to download: {link}'),
 ('documents_needed', 'ar', E'لاستكمال الحجز {number} ناقصنا:\n{missing}\nممكن إرسالها هنا على المحادثة، أو من الرابط ده: {link}'),
 ('documents_needed', 'en', E'To complete booking {number} we still need:\n{missing}\nYou can send them in this chat, or here: {link}'),
 ('document_rejected', 'ar', E'محتاجين صورة تانية من {document} ({reason}). ممكن إرسالها هنا؟'),
 ('document_rejected', 'en', E'We need another copy of the {document} ({reason}). Could you send it here?'),
 ('special_confirmed', 'ar', E'أكدنا الطلب الخاص بالحجز: {request}.{answer}'),
 ('special_confirmed', 'en', E'Your special request is confirmed: {request}.{answer}'),
 ('special_declined', 'ar', E'للأسف المورد اعتذر عن الطلب: {request}.{answer} ممكن نشوف بديل مناسب.'),
 ('special_declined', 'en', E'Unfortunately the supplier cannot arrange: {request}.{answer} We can look for an alternative.'),
 ('follow_up_1', 'ar', E'أهلاً {name}، حبيت أتابع مع حضرتك بخصوص {title}. هل في أي تفاصيل نراجعها، أو نشوف اختيارات تانية تناسب الميزانية؟'),
 ('follow_up_1', 'en', E'Hello {name}, I wanted to follow up on {title}. Is there anything you would like to go over, or shall I look at other options?'),
 ('follow_up_2', 'ar', E'أهلاً {name}، هل لسه في اهتمام برحلة {title}؟ لو التوقيت مش مناسب حالياً، ممكن أعرف الوقت الأنسب وأجهز اختيارات جديدة؟'),
 ('follow_up_2', 'en', E'Hello {name}, are you still interested in {title}? If the timing is not right, tell me what suits you and I will prepare new options.'),
 ('quote_expiring', 'ar', E'للتذكير: عرض {title} رقم {number} بسعر {total} ساري حتى {until}. تفاصيل العرض: {link}'),
 ('quote_expiring', 'en', E'A reminder: offer {number} for {title} at {total} is valid until {until}. The offer: {link}'),
 ('balance_due', 'ar', E'للتذكير: المتبقي للحجز {number} هو {balance}، ومطلوب قبل {due}. طرق الدفع: {link}'),
 ('balance_due', 'en', E'A reminder: {balance} remains for booking {number}, due by {due}. How to pay: {link}'),
 ('trip_soon', 'ar', E'باقي أسبوع على رحلة {title}. البرنامج والمستندات كلها هنا: {link}\nأي طلب أو استفسار قبل السفر، احنا موجودين على المحادثة دي.'),
 ('trip_soon', 'en', E'One week to go until {title}. Your itinerary and documents: {link}\nIf you need anything before you travel, write to us here.'),
 ('flight_tomorrow', 'ar', E'رحلة الطيران بكرة: {flight}. من الأفضل الوصول للمطار قبل الموعد بـ 3 ساعات، مع جواز السفر والتأشيرة.'),
 ('flight_tomorrow', 'en', E'Your flight is tomorrow: {flight}. Please be at the airport 3 hours before, with your passport and visa.'),
 ('checkin_today', 'ar', E'حمد لله على السلامة. تسجيل الوصول النهارده في {hotel}{pickup}. لأي مساعدة أثناء الرحلة، فريقنا موجود على المحادثة دي.'),
 ('checkin_today', 'en', E'Welcome! Check-in today is at {hotel}{pickup}. If you need anything during the trip, we are here.'),
 ('welcome_home', 'ar', E'حمد لله على السلامة {name}. يهمنا رأيك في رحلة {title}: {link}'),
 ('welcome_home', 'en', E'Welcome home, {name}. We would love to hear how {title} went: {link}'),
 ('supplier_request', 'ar', E'طلب تأكيد من {agency} · {number}\n{items}\nالضيف: {guest} · {party}\nبرجاء التأكيد أو الاعتذار من الرابط: {link}'),
 ('supplier_request', 'en', E'Confirmation request from {agency} · {number}\n{items}\nGuest: {guest} · {party}\nPlease confirm or decline here: {link}')
on conflict (key, lang) do update set body = excluded.body;   -- an agency's own wording is kept in agencies.templates

create or replace function travel.tpl(p_agency uuid, p_key text, p_lang text, p_vars jsonb) returns text
language plpgsql stable as $$
declare b text; k text; v text; l text := case when p_lang = 'en' then 'en' else 'ar' end;
begin
  select coalesce(nullif(btrim(a.templates -> p_key ->> l), ''), d.body) into b from travel.agencies a left join travel.default_templates d on d.key = p_key and d.lang = l where a.id = p_agency;
  for k, v in select * from jsonb_each_text(p_vars) loop b := replace(b, '{' || k || '}', coalesce(v, '')); end loop;
  return btrim(regexp_replace(b, ' +([،,])', '\1', 'g'));
end $$;

create or replace function travel.money(p numeric, p_cur text, p_lang text default 'en') returns text
language sql immutable as $$
  select btrim(to_char(p, case when p = trunc(p) then 'FM999,999,999,990' else 'FM999,999,999,990.00' end) || ' ' ||
    case when p_lang <> 'ar' then p_cur else coalesce((jsonb_build_object('EGP', 'جنيه', 'USD', 'دولار', 'SAR', 'ريال', 'EUR', 'يورو', 'AED', 'درهم', 'KWD', 'دينار كويتي', 'GBP', 'جنيه إسترليني', 'QAR', 'ريال قطري')) ->> p_cur, p_cur) end) $$;
create or replace function travel.link(p_path text) returns text language sql stable security definer set search_path = travel, pg_temp as $$
  select rtrim(dashboard_url, '/') || p_path from travel.platform $$;

-- a message to a customer on the chat they use (null when there is none to write to)
create or replace function travel.queue_message(p_conversation uuid, p_text text, p_source text, p_ref jsonb default '{}', p_user uuid default null, p_not_before timestamptz default now(), p_media_url text default null, p_kind text default 'text', p_file_name text default null) returns bigint
language plpgsql as $$
declare c travel.conversations%rowtype; ch travel.channels%rowtype; oid bigint;
begin
  select * into c from travel.conversations where id = p_conversation;
  if not found or coalesce(btrim(p_text), '') = '' and p_media_url is null then return null; end if;
  select * into ch from travel.channels where id = c.channel_id;
  insert into travel.outbox (agency_id, channel_id, conversation_id, to_address, kind, body, media_url, file_name, source, not_before, user_id, ref)
  values (c.agency_id, c.channel_id, c.id, c.reply_to, case when ch.kind = 'email' and p_kind = 'text' then 'email' else p_kind end, coalesce(p_text, ''), p_media_url, p_file_name, p_source, coalesce(p_not_before, now()), p_user, nullif(p_ref, '{}'))
  returning id into oid;
  return oid;
end $$;
create or replace function travel.latest_conversation(p_customer uuid) returns uuid
language sql stable as $$ select id from travel.conversations where customer_id = p_customer order by last_inbound_at desc nulls last, created_at desc limit 1 $$;
-- Where to write to a customer: the chat they already have, or a new one on the agency's WhatsApp when only their number is known
-- (they booked by phone, or came in with an import). For messages about their own booking, never for campaigns.
create or replace function travel.open_chat(p_customer uuid) returns uuid
language plpgsql as $$
declare conv uuid := travel.latest_conversation(p_customer); cu travel.customers%rowtype; ch uuid; k text;
begin
  if conv is not null then return conv; end if;
  select * into cu from travel.customers where id = p_customer; k := regexp_replace(coalesce(cu.phone, ''), '\D', '', 'g');
  if k = '' or cu.kind = 'blocked' then return null; end if;
  select id into ch from travel.channels where agency_id = cu.agency_id and kind = 'whatsapp' and active order by created_at limit 1;
  if ch is null then return null; end if;
  insert into travel.conversations (agency_id, customer_id, channel_id, thread_key, reply_to) values (cu.agency_id, cu.id, ch, k, k)
  on conflict (channel_id, thread_key) do update set customer_id = excluded.customer_id returning id into conv;
  return conv;
end $$;
create or replace function travel.can_write(p_customer uuid) returns boolean
language sql stable as $$
  select travel.latest_conversation(c.id) is not null or (c.phone ~ '\d' and c.kind <> 'blocked' and exists (select 1 from travel.channels h where h.agency_id = c.agency_id and h.kind = 'whatsapp' and h.active)) from travel.customers c where c.id = p_customer $$;

-- an automatic message about a booking, in the customer's language
create or replace function travel.tell_booking(p_booking uuid, p_key text, p_vars jsonb default '{}', p_source text default 'status', p_not_before timestamptz default now()) returns bigint
language plpgsql as $$
declare b travel.bookings%rowtype; cu travel.customers%rowtype;
begin
  select * into b from travel.bookings where id = p_booking;
  select * into cu from travel.customers where id = b.customer_id;
  return travel.queue_message(coalesce(b.conversation_id, travel.open_chat(b.customer_id)),
    travel.tpl(b.agency_id, p_key, cu.lang, jsonb_build_object('number', b.number, 'title', b.title, 'name', split_part(cu.name, ' ', 1), 'link', travel.link('/t/' || b.token)) || p_vars),
    p_source, jsonb_build_object('booking_id', b.id, 'key', p_key), null, p_not_before);
end $$;

-- ---- money on a booking -----------------------------------------------------------------------------------
create or replace function travel.booking_money(p_booking uuid) returns jsonb
language sql stable as $$
  select jsonb_build_object('currency', b.currency, 'total', b.total, 'deposit', b.deposit, 'paid', p.paid, 'refunded', p.refunded, 'balance', b.total - p.paid + p.refunded,
      'to_check', p.to_check, 'cost', b.cost, 'profit', b.total - b.cost, 'supplier_paid', p.supplier_paid, 'supplier_owed', b.cost - p.supplier_paid,
      -- what has to be in before the booking can be confirmed
      'needed_now', greatest(0, case (select confirm_requires from travel.agencies where id = b.agency_id) when 'nothing' then 0 when 'full_payment' then b.total else least(b.deposit, b.total) end - (p.paid - p.refunded)),
      'due_on', b.balance_due_on)
    from travel.bookings b, lateral (
      select coalesce(sum(amount_booking) filter (where direction = 'in' and status = 'received'), 0) as paid, coalesce(sum(amount_booking) filter (where direction = 'refund' and status = 'received'), 0) as refunded,
             coalesce(sum(amount_booking) filter (where direction = 'in' and status = 'to_check'), 0) as to_check, coalesce(sum(amount_booking) filter (where direction = 'out' and status = 'received'), 0) as supplier_paid
        from travel.payments where booking_id = b.id) p
   where b.id = p_booking
$$;

-- ---- rooms and seats --------------------------------------------------------------------------------------
-- takes (or gives back) what a line needs; true when everything was on file and is now held
create or replace function travel.hold_item(p_item uuid, p_take boolean) returns boolean
language plpgsql as $$
declare i travel.booking_items%rowtype; b travel.bookings%rowtype; n int; need int; seats int; ps text;
begin
  select * into i from travel.booking_items where id = p_item for update;
  if i.held = p_take then return i.held; end if;
  select * into b from travel.bookings where id = i.booking_id;
  seats := b.adults + (select count(*) from unnest(b.child_ages) x where x >= 2);
  if i.fare_id is not null then
    if p_take then update travel.flight_fares set seats_sold = seats_sold + seats where id = i.fare_id and seats_total - seats_sold >= seats;
    else update travel.flight_fares set seats_sold = greatest(0, seats_sold - seats) where id = i.fare_id; end if;
  elsif i.departure_id is not null and i.kind = 'package' then
    if p_take then update travel.departures set seats_sold = seats_sold + seats, status = case when seats_sold + seats >= seats_total then 'full' else status end where id = i.departure_id and status = 'open' and seats_total - seats_sold >= seats;
    else update travel.departures set seats_sold = greatest(0, seats_sold - seats), status = case when status = 'full' then 'open' else status end where id = i.departure_id; end if;
  elsif i.product_id is not null then
    need := case when i.kind = 'hotel' then greatest(i.nights, 1) else 1 end;
    if p_take then
      -- lock the days first, so two bookings at once cannot both take the last room
      perform 1 from travel.allotments a where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need order by a.day for update;
      select count(*) into n from travel.allotments a where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need and a.total - a.sold >= i.qty and not a.stop_sale;
      if n < need then return false; end if;
      update travel.allotments a set sold = sold + i.qty, updated_at = now() where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need;
    else
      update travel.allotments a set sold = greatest(0, sold - i.qty), updated_at = now() where a.product_id = i.product_id and a.room_type_id is not distinct from i.room_type_id and a.day >= i.start_date and a.day < i.start_date + need;
    end if;
  else return false; end if;
  get diagnostics n = row_count;
  if p_take and n = 0 then return false; end if;
  update travel.booking_items set held = p_take where id = p_item;
  return p_take;
end $$;

-- ---- an accepted offer becomes a booking request -----------------------------------------------------------------
-- p_options: optional lines the customer added. p_travelers: [{"full_name", "kind", "birth_date", "nationality"…}]
create or replace function travel.book_quote(p_quote uuid, p_actor text default 'customer', p_user uuid default null, p_options uuid[] default '{}', p_travelers jsonb default '[]') returns jsonb
language plpgsql as $$
declare q travel.quotes%rowtype; b travel.bookings%rowtype; ag travel.agencies%rowtype; i travel.quote_items%rowtype; t jsonb; pos int := 0; k int; age int; iid uuid; held boolean; extra numeric := 0; extra_cost numeric := 0; ttype text; names text;
begin
  select * into q from travel.quotes where id = p_quote for update;
  if not found then return '{"ok": false, "reason": "no_such_quote"}'; end if;
  select * into b from travel.bookings where quote_id = q.id and status <> 'cancelled';
  if found then return jsonb_build_object('ok', true, 'already', true, 'booking_id', b.id, 'number', b.number, 'token', b.token, 'status', b.status); end if;
  if q.status not in ('draft', 'sent', 'viewed') then return jsonb_build_object('ok', false, 'reason', 'quote_is_' || q.status); end if;
  if q.valid_until < now() then update travel.quotes set status = 'expired' where id = q.id; return '{"ok": false, "reason": "quote_expired"}'; end if;
  if q.departure_id is not null and not exists (select 1 from travel.departures d where d.id = q.departure_id and d.status = 'open' and d.seats_total - d.seats_sold >= q.adults + (select count(*) from unnest(q.child_ages) x where x >= 2)) then
    return '{"ok": false, "reason": "departure_full"}';
  end if;
  select * into ag from travel.agencies where id = q.agency_id;
  select coalesce(sum(price), 0), coalesce(sum(cost), 0) into extra, extra_cost from travel.quote_items where quote_id = q.id and optional and id = any (p_options);
  ttype := coalesce((select trip_type from travel.leads where id = q.lead_id), (select type from travel.packages where id = q.package_id));
  insert into travel.bookings (agency_id, number, quote_id, customer_id, conversation_id, lead_id, package_id, departure_id, title, trip_type, start_date, end_date, adults, child_ages, rooms, currency, cost, total, deposit, balance_due_on, itinerary, assigned_to, source, emergency_contact)
  values (q.agency_id, travel.next_number(q.agency_id, 'B'), q.id, q.customer_id, q.conversation_id, q.lead_id, q.package_id, q.departure_id, q.title, ttype, q.start_date, q.end_date, q.adults, q.child_ages, q.rooms, q.currency,
          q.cost + extra_cost, q.total + extra, travel.deposit_of(q.agency_id, q.total + extra), greatest(q.start_date - ag.balance_due_days, travel.today(q.agency_id)), q.itinerary,
          coalesce((select assigned_to from travel.leads where id = q.lead_id), travel.pick_assignee(q.agency_id, '{operations,sales,manager,owner}')),
          case p_actor when 'agent' then 'agent' when 'customer' then 'web' else 'staff' end, coalesce(ag.profile ->> 'emergency_phone', ag.profile ->> 'phone', ''))
  returning * into b;
  for i in select * from travel.quote_items where quote_id = q.id and (not optional or id = any (p_options)) order by position loop
    insert into travel.booking_items (agency_id, booking_id, position, kind, title, title_ar, details, product_id, room_type_id, fare_id, departure_id, supplier_id, start_date, end_date, nights, qty, meal_plan, cost, price, source_currency, source_cost)
    values (i.agency_id, b.id, i.position, i.kind, i.title, i.title_ar, i.details, i.product_id, i.room_type_id, i.fare_id, i.departure_id, i.supplier_id, i.start_date, i.end_date, i.nights, i.qty, i.meal_plan, i.cost, i.price, i.source_currency, i.source_cost)
    returning id into iid;
    held := travel.hold_item(iid, true);
  end loop;
  -- the travelers: what we were given, then one line for each person still to be named
  for t in select * from jsonb_array_elements(case when jsonb_typeof(p_travelers) = 'array' then p_travelers else '[]' end) loop
    insert into travel.booking_travelers (agency_id, booking_id, position, full_name, is_lead, kind, birth_date, nationality, gender, relation, sharing)
    values (b.agency_id, b.id, pos, btrim(coalesce(t ->> 'full_name', '')), pos = 0, coalesce(nullif(t ->> 'kind', ''), 'adult'), travel.as_date(t ->> 'birth_date'), nullif(t ->> 'nationality', ''), case when t ->> 'gender' in ('m', 'f') then t ->> 'gender' end, coalesce(t ->> 'relation', ''), nullif(t ->> 'sharing', ''));
    pos := pos + 1;
  end loop;
  select count(*) into k from travel.booking_travelers where booking_id = b.id and kind = 'adult';
  for k in k + 1..b.adults loop
    insert into travel.booking_travelers (agency_id, booking_id, position, full_name, is_lead, kind) values (b.agency_id, b.id, pos, case when pos = 0 then (select name from travel.customers where id = b.customer_id) else '' end, pos = 0, 'adult'); pos := pos + 1;
  end loop;
  if not exists (select 1 from travel.booking_travelers where booking_id = b.id and kind <> 'adult') then
    foreach age in array b.child_ages loop
      insert into travel.booking_travelers (agency_id, booking_id, position, kind, relation) values (b.agency_id, b.id, pos, case when age < 2 then 'infant' else 'child' end, 'age ' || age); pos := pos + 1;
    end loop;
  end if;
  if exists (select 1 from travel.booking_items where booking_id = b.id and kind = 'visa') or ttype in ('umrah', 'hajj') then
    update travel.booking_travelers set visa_status = 'not_started' where booking_id = b.id;
  end if;
  if q.departure_id is not null then update travel.booking_travelers set sharing = coalesce(sharing, (select priced ->> 'sharing' from travel.quote_items where quote_id = q.id and kind = 'package' limit 1)) where booking_id = b.id and kind = 'adult'; end if;

  update travel.quotes set status = 'accepted', decided_at = now() where id = q.id;
  update travel.leads set stage = 'won', closed_at = now(), updated_at = now() where id = q.lead_id;
  update travel.customers set kind = 'customer' where id = b.customer_id and kind = 'lead';
  update travel.special_requests set booking_id = b.id, updated_at = now() where lead_id = b.lead_id and booking_id is null;
  update travel.documents set booking_id = b.id where customer_id = b.customer_id and booking_id is null and created_at > now() - interval '60 days';
  update travel.campaign_recipients set booked_id = b.id where customer_id = b.customer_id and booked_id is null and campaign_id in (select id from travel.campaigns where sent_at > now() - interval '30 days');
  insert into travel.booking_history (agency_id, booking_id, to_status, actor, by_user) values (b.agency_id, b.id, 'requested', p_actor, p_user);
  names := (select name from travel.customers where id = b.customer_id);
  perform travel.log_event(b.agency_id, 'booking_requested', p_actor, b.number || ' · ' || names || ' · ' || b.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'quote_id', q.id, 'lead_id', b.lead_id, 'conversation_id', b.conversation_id, 'number', b.number, 'total', b.total, 'currency', b.currency), p_user);
  perform travel.add_task(b.agency_id, 'verify_booking', 'Verify booking ' || b.number, 'Check availability and prices with the suppliers, then ask them to confirm.', jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'conversation_id', b.conversation_id, 'number', b.number), now() + interval '2 hours', 'high', b.assigned_to);
  perform travel.notify_team(b.agency_id, 'booking', b.number || ' · ' || names || ' · ' || b.title, '/bookings/' || b.id);
  perform travel.queue_sync(b.agency_id, 'customer', b.customer_id); perform travel.queue_sync(b.agency_id, 'booking', b.id);
  -- from the web page nobody has told the customer yet; in the chat the agent does it herself
  if p_actor <> 'agent' then perform travel.tell_booking(b.id, 'booking_received'); end if;
  return jsonb_build_object('ok', true, 'booking_id', b.id, 'number', b.number, 'token', b.token, 'status', b.status, 'total', b.total, 'deposit', b.deposit, 'currency', b.currency);
end $$;

-- /q/<token>: "book this trip", with the link's secret and nothing else
create or replace function travel.accept_quote(p_token text, p_options uuid[] default '{}', p_travelers jsonb default '[]', p_note text default '') returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare q travel.quotes%rowtype; r jsonb;
begin
  select * into q from travel.quotes where token = p_token; if not found then return '{"ok": false, "reason": "no_such_quote"}'; end if;
  r := travel.book_quote(q.id, 'customer', null, p_options, p_travelers);
  if (r ->> 'ok')::boolean and not r ? 'already' and btrim(coalesce(p_note, '')) <> '' then
    perform travel.add_special(q.agency_id, jsonb_build_object('customer_id', q.customer_id, 'booking_id', r -> 'booking_id', 'request', p_note), 'web');
  end if;
  return r - 'booking_id';
end $$;

-- what goes to the agency's own system (nothing when no connector writes back)
create or replace function travel.queue_sync(p_agency uuid, p_entity text, p_id uuid) returns void
language sql as $$
  -- a payment never travels alone: a booking older than the connection, or that came from another system, goes with it
  insert into travel.sync_queue (agency_id, connector_id, entity, entity_id)
  select p_agency, c.id, 'booking', b.id from travel.payments p join travel.bookings b on b.id = p.booking_id cross join travel.connectors c
   where p_entity = 'payment' and p.id = p_id and c.agency_id = p_agency and c.active and c.direction in ('out', 'both') and c.kind in ('odoo', 'rest') and (b.ext_id is null or b.ext_source is distinct from c.id::text)
  on conflict do nothing;
  insert into travel.sync_queue (agency_id, connector_id, entity, entity_id)
  select p_agency, c.id, p_entity, p_id from travel.connectors c where c.agency_id = p_agency and c.active and c.direction in ('out', 'both') and c.kind in ('odoo', 'rest')
  on conflict do nothing
$$;

-- ---- where the booking stands: worked out, never typed in ------------------------------------------------------------
create or replace function travel.booking_refresh(p_booking uuid, p_user uuid default null) returns text
language plpgsql as $$
declare b travel.bookings%rowtype; m jsonb; open_items int; asked int; nxt text; needed numeric; lang text;
begin
  select * into b from travel.bookings where id = p_booking for update;
  if not found or b.status not in ('requested', 'confirming', 'awaiting_payment') then return b.status; end if;
  m := travel.booking_money(p_booking); needed := (m ->> 'needed_now')::numeric;
  select count(*) filter (where status in ('pending', 'requested', 'declined')), count(*) filter (where status in ('requested', 'confirmed')) into open_items, asked from travel.booking_items where booking_id = p_booking;
  nxt := case when open_items = 0 and exists (select 1 from travel.booking_items where booking_id = p_booking and status = 'confirmed') then case when needed <= 0 then 'confirmed' else 'awaiting_payment' end
               when asked > 0 then 'confirming' else 'requested' end;
  if nxt = b.status then return nxt; end if;
  update travel.bookings set status = nxt, updated_at = now(), confirmed_at = case when nxt = 'confirmed' then now() else confirmed_at end where id = p_booking;
  insert into travel.booking_history (agency_id, booking_id, from_status, to_status, by_user, actor) values (b.agency_id, b.id, b.status, nxt, p_user, case when p_user is null then 'system' else 'staff' end);
  select c.lang into lang from travel.customers c where c.id = b.customer_id;
  if nxt = 'awaiting_payment' then
    perform travel.tell_booking(p_booking, 'awaiting_payment', jsonb_build_object('amount', travel.money(needed, b.currency, lang)));
    perform travel.log_event(b.agency_id, 'awaiting_payment', 'system', b.number || ' · ' || travel.money(needed, b.currency), jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'amount', needed, 'currency', b.currency), p_user);
  elsif nxt = 'confirmed' then
    perform travel.tell_booking(p_booking, 'booking_confirmed');
    perform travel.log_event(b.agency_id, 'booking_confirmed', 'system', b.number || ' · ' || b.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number), p_user);
    update travel.tasks set status = 'done', done_at = now(), done_by = p_user where booking_id = b.id and status = 'open' and kind in ('verify_booking', 'supplier_confirmation');
    perform travel.queue_sync(b.agency_id, 'booking', b.id);
  end if;
  return nxt;
end $$;

-- the later steps, by a person (or the clock, on the travel dates)
create or replace function travel.set_booking_status(p_booking uuid, p_status text, p_user uuid default null, p_note text default '') returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; allowed text[]; i uuid;
begin
  select * into b from travel.bookings where id = p_booking for update;
  if not found then return '{"ok": false, "reason": "no_such_booking"}'; end if;
  allowed := case b.status when 'requested' then '{cancelled}' when 'confirming' then '{cancelled}' when 'awaiting_payment' then '{cancelled}' when 'confirmed' then '{documents_issued,travelling,cancelled}'
                           when 'documents_issued' then '{travelling,cancelled}' when 'travelling' then '{completed}' else '{}' end::text[];
  if p_status = 'confirmed' then return '{"ok": false, "reason": "confirmed_only_by_suppliers_and_payment"}'; end if;
  if not p_status = any (allowed) then return jsonb_build_object('ok', false, 'reason', 'not_from_here', 'status', b.status, 'allowed', to_jsonb(allowed)); end if;
  update travel.bookings set status = p_status, updated_at = now(), cancelled_at = case when p_status = 'cancelled' then now() else cancelled_at end, cancel_reason = case when p_status = 'cancelled' then p_note else cancel_reason end where id = p_booking;
  insert into travel.booking_history (agency_id, booking_id, from_status, to_status, by_user, actor, note) values (b.agency_id, b.id, b.status, p_status, p_user, case when p_user is null then 'system' else 'staff' end, coalesce(p_note, ''));
  if p_status = 'cancelled' then
    for i in select id from travel.booking_items where booking_id = p_booking and held loop perform travel.hold_item(i, false); end loop;
    update travel.booking_items set status = 'cancelled' where booking_id = p_booking;
    update travel.supplier_requests set status = 'cancelled' where booking_id = p_booking and status in ('sent', 'viewed');
    update travel.tasks set status = 'cancelled', done_at = now() where booking_id = p_booking and status = 'open';
    if (travel.booking_money(p_booking) ->> 'paid')::numeric > (travel.booking_money(p_booking) ->> 'refunded')::numeric then
      perform travel.add_task(b.agency_id, 'payment_check', 'Settle the refund for ' || b.number, 'The booking was cancelled after money came in.', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now() + interval '2 days', 'high');
    end if;
  end if;
  if p_status in ('cancelled', 'documents_issued') then perform travel.tell_booking(p_booking, case p_status when 'cancelled' then 'booking_cancelled' else 'documents_issued' end); end if;
  if p_status = 'completed' then perform travel.tell_booking(p_booking, 'welcome_home', jsonb_build_object('link', travel.link('/t/' || b.token || '#rate')), 'concierge'); end if;
  perform travel.log_event(b.agency_id, 'booking_' || p_status, case when p_user is null then 'system' else 'staff' end, b.number || ' · ' || b.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number), p_user);
  perform travel.queue_sync(b.agency_id, 'booking', b.id);
  return jsonb_build_object('ok', true, 'status', p_status);
end $$;

-- ---- suppliers confirm ----------------------------------------------------------------------------------------------------
-- who hears about a special request: only the suppliers it is for. A van driver is not told about an allergy.
create or replace function travel.special_fits(p_category text, p_request text, p_kinds text[]) returns boolean
language sql immutable as $$
  select p_kinds && case p_category when 'accessibility' then '{hotel,package,flight,transfer,activity}'::text[] when 'medical' then '{hotel,package,flight,meal}' when 'dietary' then '{hotel,package,flight,meal,activity}'
                    when 'family' then '{hotel,package}' when 'religious' then '{hotel,package,meal}' when 'business' then '{hotel,package}' else '{hotel,package,meal,extra}' end::text[]
      or ('transfer' = any (p_kinds) and p_request ~* '(child|baby|booster|car) ?seat|كرسي (أطفال|طفل)|مقعد')
$$;
-- one message per supplier with everything they provide, and a link that needs no account
create or replace function travel.ask_suppliers(p_booking uuid, p_user uuid default null, p_items uuid[] default null) returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; ag travel.agencies%rowtype; s travel.suppliers%rowtype; ch uuid; ids uuid[]; txt text; tok text; asked int := 0; no_contact jsonb := '[]'; via text; lang text; own int;
begin
  select * into b from travel.bookings where id = p_booking;
  if not found or b.status in ('cancelled', 'completed') then return '{"ok": false, "reason": "booking_closed"}'; end if;
  select * into ag from travel.agencies where id = b.agency_id;
  select id into ch from travel.channels where agency_id = b.agency_id and kind = 'whatsapp' and active order by created_at limit 1;
  for s in select distinct x.* from travel.suppliers x join travel.booking_items i on i.supplier_id = x.id where i.booking_id = p_booking and i.status in ('pending', 'declined') and (p_items is null or i.id = any (p_items)) loop
    select array_agg(i.id order by i.position), string_agg('• ' || i.title || coalesce(' · ' || to_char(i.start_date, 'DD Mon YYYY') || case when i.end_date > i.start_date then ' → ' || to_char(i.end_date, 'DD Mon YYYY') else '' end, '') || case when i.qty > 1 then ' × ' || i.qty else '' end || case when i.meal_plan is not null then ' · ' || i.meal_plan else '' end, E'\n' order by i.position)
      into ids, txt from travel.booking_items i where i.booking_id = p_booking and i.supplier_id = s.id and i.status in ('pending', 'declined') and (p_items is null or i.id = any (p_items));
    txt := txt || coalesce((select E'\n' || string_agg('★ ' || r.request, E'\n') from travel.special_requests r where r.booking_id = p_booking and r.status in ('new', 'asked') and travel.special_fits(r.category, r.request, (select array_agg(kind) from travel.booking_items where id = any (ids)))), '');
    via := case when s.whatsapp <> '' and ch is not null then 'whatsapp' when s.email <> '' then 'email' else 'link' end;
    lang := case when s.country in ('EG', 'SA', 'AE', 'KW', 'QA', 'BH', 'OM', 'JO', 'LB', 'MA', 'TN') then 'ar' else 'en' end;
    tok := replace(gen_random_uuid()::text, '-', '');
    txt := travel.tpl(b.agency_id, 'supplier_request', lang, jsonb_build_object('agency', case when lang = 'ar' then coalesce(nullif(ag.name_ar, ''), ag.name) else ag.name end, 'number', b.number, 'items', txt,
             'guest', (select coalesce(nullif(full_name, ''), (select name from travel.customers where id = b.customer_id)) from travel.booking_travelers where booking_id = b.id order by position limit 1),
             'party', b.adults || case when lang = 'ar' then ' بالغ' else ' adults' end || case when cardinality(b.child_ages) > 0 then case when lang = 'ar' then ' + أطفال ' else ' + children ' end || array_to_string(b.child_ages, ', ') else '' end, 'link', travel.link('/c/' || tok)));
    insert into travel.supplier_requests (agency_id, booking_id, supplier_id, item_ids, token, via, message) values (b.agency_id, b.id, s.id, ids, tok, via, txt);
    if via = 'whatsapp' then insert into travel.outbox (agency_id, channel_id, to_address, body, source, user_id, ref) values (b.agency_id, ch, regexp_replace(s.whatsapp, '\D', '', 'g'), txt, 'supplier', p_user, jsonb_build_object('booking_id', b.id, 'supplier_id', s.id));
    elsif via = 'email' then insert into travel.outbox (agency_id, to_address, kind, subject, body, source, user_id, ref) values (b.agency_id, s.email, 'email', b.number || ' · ' || ag.name, txt, 'supplier', p_user, jsonb_build_object('booking_id', b.id, 'supplier_id', s.id));
    else no_contact := no_contact || jsonb_build_object('supplier', s.name, 'link', travel.link('/c/' || tok)); end if;
    update travel.booking_items set status = 'requested' where id = any (ids);
    asked := asked + 1;
  end loop;
  update travel.special_requests r set status = 'asked', updated_at = now() where r.booking_id = p_booking and r.status = 'new' and exists (select 1 from travel.supplier_requests q where q.booking_id = p_booking and q.status in ('sent', 'viewed')
     and travel.special_fits(r.category, r.request, (select array_agg(kind) from travel.booking_items where id = any (q.item_ids))));
  select count(*) into own from travel.booking_items where booking_id = p_booking and status = 'pending' and supplier_id is null;
  if asked > 0 then
    perform travel.log_event(b.agency_id, 'suppliers_asked', 'staff', b.number || ' · ' || asked, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'count', asked), p_user);
    perform travel.add_task(b.agency_id, 'supplier_confirmation', 'Supplier confirmations for ' || b.number, '', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now() + interval '1 day', 'normal', b.assigned_to);
  end if;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where booking_id = p_booking and kind = 'verify_booking' and status = 'open';
  perform travel.booking_refresh(p_booking, p_user);
  return jsonb_build_object('ok', true, 'asked', asked, 'no_contact', no_contact, 'without_supplier', own);
end $$;

create or replace function travel.set_item(p_item uuid, p_status text, p_ref text default '', p_user uuid default null, p_actor text default 'staff') returns jsonb
language plpgsql as $$
declare i travel.booking_items%rowtype; b travel.bookings%rowtype;
begin
  select * into i from travel.booking_items where id = p_item for update;
  if not found or p_status not in ('pending', 'confirmed', 'declined', 'cancelled') then return '{"ok": false}'; end if;
  select * into b from travel.bookings where id = i.booking_id;
  if b.status = 'cancelled' then return '{"ok": false, "reason": "booking_cancelled"}'; end if;
  if p_status in ('declined', 'cancelled') and i.held then perform travel.hold_item(p_item, false); end if;
  update travel.booking_items set status = p_status, confirmation_ref = coalesce(nullif(btrim(p_ref), ''), confirmation_ref), confirmed_at = case when p_status = 'confirmed' then now() end where id = p_item;
  if p_status = 'declined' then
    perform travel.add_task(b.agency_id, 'verify_booking', 'Find an alternative: ' || i.title, 'The supplier declined it for ' || b.number || '.', jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id, 'conversation_id', b.conversation_id), now() + interval '2 hours', 'urgent', b.assigned_to);
    perform travel.notify_team(b.agency_id, 'declined', b.number || ' · ' || i.title, '/bookings/' || b.id);
  end if;
  perform travel.log_event(b.agency_id, 'item_' || p_status, p_actor, b.number || ' · ' || i.title, jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'item', i.title, 'ref', p_ref), p_user);
  return jsonb_build_object('ok', true, 'booking', travel.booking_refresh(b.id, p_user));
end $$;

-- /c/<token>: what the supplier sees and answers
create or replace function travel.supplier_request_view(p_token text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare r travel.supplier_requests%rowtype; b travel.bookings%rowtype; ag travel.agencies%rowtype;
begin
  update travel.supplier_requests set status = case when status = 'sent' then 'viewed' else status end where token = p_token returning * into r;
  if not found then return null; end if;
  select * into b from travel.bookings where id = r.booking_id; select * into ag from travel.agencies where id = r.agency_id;
  return jsonb_build_object('status', r.status, 'number', b.number, 'reply_ref', r.reply_ref, 'reply_note', r.reply_note, 'supplier', (select jsonb_build_object('name', name, 'country', country) from travel.suppliers where id = r.supplier_id),
    'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'profile', ag.profile - array['bank', 'instapay']), 'adults', b.adults, 'child_ages', to_jsonb(b.child_ages),
    'guests', (select jsonb_agg(full_name order by position) from travel.booking_travelers where booking_id = b.id and full_name <> ''),
    -- their own price only: what the agency pays them, never what the customer pays
    'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'title', i.title, 'details', i.details, 'start_date', i.start_date, 'end_date', i.end_date, 'nights', i.nights, 'qty', i.qty, 'meal_plan', i.meal_plan, 'status', i.status, 'net', i.source_cost, 'currency', i.source_currency) order by i.position) from travel.booking_items i where i.id = any (r.item_ids)),
    'special', (select jsonb_agg(jsonb_build_object('id', s.id, 'request', s.request, 'category', s.category, 'status', s.status)) from travel.special_requests s where s.booking_id = b.id and s.status in ('new', 'asked', 'confirmed', 'declined') and travel.special_fits(s.category, s.request, (select array_agg(kind) from travel.booking_items where id = any (r.item_ids)))));
end $$;
-- p_answers: {"items": {"<id>": "confirmed" | "declined"}, "special": {"<id>": "confirmed" | "declined"}}
create or replace function travel.supplier_answer(p_token text, p_answers jsonb, p_ref text, p_note text, p_by text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare r travel.supplier_requests%rowtype; k text; v text; yes int := 0; no int := 0;
begin
  select * into r from travel.supplier_requests where token = p_token for update;
  if not found or r.status in ('confirmed', 'declined', 'cancelled') then return jsonb_build_object('ok', false, 'reason', coalesce('already_' || r.status, 'no_such_request')); end if;
  for k, v in select * from jsonb_each_text(coalesce(p_answers -> 'items', '{}')) loop
    continue when not k::uuid = any (r.item_ids) or v not in ('confirmed', 'declined');
    if v = 'confirmed' then yes := yes + 1; else no := no + 1; end if;
  end loop;
  if yes + no < cardinality(r.item_ids) then return '{"ok": false, "reason": "answer_every_line"}'; end if;
  update travel.supplier_requests set status = case when no = 0 then 'confirmed' else 'declined' end, answered_at = now(), reply_ref = left(coalesce(p_ref, ''), 80), reply_note = left(coalesce(p_note, ''), 1000), answered_by = left(coalesce(p_by, ''), 80) where id = r.id;
  for k, v in select * from jsonb_each_text(coalesce(p_answers -> 'special', '{}')) loop
    continue when v not in ('confirmed', 'declined');
    perform travel.answer_special(s.id, v, coalesce(p_note, ''), null, 'supplier') from travel.special_requests s where s.id = k::uuid and s.booking_id = r.booking_id and travel.special_fits(s.category, s.request, (select array_agg(kind) from travel.booking_items where id = any (r.item_ids)))
       and not (v = 'confirmed' and s.status = 'declined');   -- two suppliers may be asked: one "no" is a no
  end loop;
  for k, v in select * from jsonb_each_text(p_answers -> 'items') loop
    if k::uuid = any (r.item_ids) then perform travel.set_item(k::uuid, v, p_ref, null, 'supplier'); end if;
  end loop;
  return jsonb_build_object('ok', true, 'confirmed', yes, 'declined', no);
end $$;

-- /sp/<token>: the supplier's own page — requests to answer, their rooms and what is left
create or replace function travel.supplier_portal(p_token text) returns jsonb
language sql stable security definer set search_path = travel, pg_temp as $$
  select jsonb_build_object('supplier', jsonb_build_object('name', s.name, 'kind', s.kind, 'country', s.country), 'agency', (select jsonb_build_object('name', name, 'name_ar', name_ar, 'profile', profile - array['bank', 'instapay']) from travel.agencies where id = s.agency_id),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('token', r.token, 'status', r.status, 'number', b.number, 'sent_at', r.sent_at, 'start_date', b.start_date, 'items', (select string_agg(i.title, ' · ' order by i.position) from travel.booking_items i where i.id = any (r.item_ids))) order by r.sent_at desc), '[]')
                   from (select * from travel.supplier_requests x where x.supplier_id = s.id and x.status <> 'cancelled' order by x.sent_at desc limit 40) r join travel.bookings b on b.id = r.booking_id),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'kind', p.kind, 'rooms', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name) from travel.room_types t where t.product_id = p.id and t.active),
                   'days', (select jsonb_agg(jsonb_build_object('room', a.room_type_id, 'day', a.day, 'total', a.total, 'sold', a.sold, 'stop', a.stop_sale) order by a.day) from travel.allotments a where a.product_id = p.id and a.day between current_date and current_date + 41)) order by (p.kind = 'hotel') desc, p.name), '[]')
                   from travel.products p where p.supplier_id = s.id and p.active))
    from travel.suppliers s where s.portal_token = p_token and s.active
$$;
create or replace function travel.set_allotment(p_product uuid, p_room uuid, p_from date, p_to date, p_total int, p_stop boolean default false, p_by text default 'staff') returns int
language plpgsql as $$
declare n int; ag uuid;
begin
  select agency_id into ag from travel.products where id = p_product;
  if ag is null or p_to < p_from or p_to - p_from > 400 or p_total < 0 or (p_room is not null and not exists (select 1 from travel.room_types where id = p_room and product_id = p_product)) then return 0; end if;
  insert into travel.allotments (agency_id, product_id, room_type_id, day, total, stop_sale, updated_by)
  select ag, p_product, p_room, d::date, p_total, coalesce(p_stop, false), p_by from generate_series(p_from, p_to, interval '1 day') d
  on conflict (product_id, coalesce(room_type_id, '00000000-0000-0000-0000-000000000000'::uuid), day) do update set total = excluded.total, stop_sale = excluded.stop_sale, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count; return n;
end $$;
create or replace function travel.supplier_set_allotment(p_token text, p_product uuid, p_room uuid, p_from date, p_to date, p_total int, p_stop boolean) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare s travel.suppliers%rowtype; n int;
begin
  select * into s from travel.suppliers where portal_token = p_token and active;
  if not found or not exists (select 1 from travel.products where id = p_product and supplier_id = s.id) then return '{"ok": false}'; end if;
  n := travel.set_allotment(p_product, p_room, greatest(p_from, current_date), p_to, p_total, p_stop, 'supplier');
  perform travel.log_event(s.agency_id, 'supplier_availability', 'supplier', s.name || ' · ' || p_from || ' → ' || p_to || ' · ' || case when p_stop then 'stop sale' else p_total::text end, '{}');
  return jsonb_build_object('ok', n > 0, 'days', n);
end $$;
-- a new rate from the supplier waits, switched off, until somebody at the agency looks at it
create or replace function travel.supplier_propose_rate(p_token text, p_product uuid, p_room uuid, p_meal text, p_from date, p_to date, p_cost numeric, p_currency text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare s travel.suppliers%rowtype; rid uuid; pn text;
begin
  select * into s from travel.suppliers where portal_token = p_token and active;
  select name into pn from travel.products where id = p_product and supplier_id = s.id;
  if pn is null or p_to < p_from or p_cost <= 0 or (p_room is not null and not exists (select 1 from travel.room_types where id = p_room and product_id = p_product)) then return '{"ok": false}'; end if;
  insert into travel.rate_plans (agency_id, product_id, room_type_id, name, meal_plan, currency, valid_from, valid_to, basis, cost, active)
  select s.agency_id, p_product, p_room, 'From ' || s.name || ' ' || to_char(now(), 'YYYY-MM-DD'), nullif(p_meal, ''), upper(p_currency), p_from, p_to,
         coalesce((select basis from travel.rate_plans where product_id = p_product order by created_at desc limit 1), 'room_night'), p_cost, false returning id into rid;
  perform travel.add_task(s.agency_id, 'other', 'Review a new rate from ' || s.name, pn || ' · ' || p_from || ' → ' || p_to || ' · ' || p_cost || ' ' || upper(p_currency), jsonb_build_object('product_id', p_product, 'rate_id', rid), now() + interval '1 day');
  return '{"ok": true}';
end $$;

-- ---- special requests --------------------------------------------------------------------------------------------------------
create or replace function travel.add_special(p_agency uuid, p jsonb, p_by text default 'agent') returns jsonb
language plpgsql as $$
declare sid uuid; cat text := p ->> 'category'; cu uuid := (p ->> 'customer_id')::uuid; bk uuid := (p ->> 'booking_id')::uuid;
begin
  if coalesce(btrim(p ->> 'request'), '') = '' then return '{"ok": false, "reason": "nothing_asked"}'; end if;
  if cat is null or cat not in ('honeymoon', 'anniversary', 'family', 'accessibility', 'dietary', 'medical', 'luxury', 'religious', 'business', 'personal') then cat := 'personal'; end if;
  select id into sid from travel.special_requests where customer_id = cu and booking_id is not distinct from bk and travel.norm(request) = travel.norm(p ->> 'request') limit 1;
  if sid is not null then return jsonb_build_object('ok', true, 'already_noted', true); end if;
  insert into travel.special_requests (agency_id, customer_id, lead_id, booking_id, category, request, budget, budget_currency, created_by)
  values (p_agency, cu, (p ->> 'lead_id')::uuid, bk, cat, left(btrim(p ->> 'request'), 600), travel.as_num(p ->> 'budget'), nullif(p ->> 'currency', ''), p_by) returning id into sid;
  perform travel.log_event(p_agency, 'special_request', case when p_by = 'agent' then 'agent' when p_by = 'web' then 'customer' else 'staff' end, p ->> 'request', p - array['request', 'budget', 'currency'] || jsonb_build_object('category', cat));
  -- before a booking it is only noted; on a booking somebody has to arrange it
  if bk is not null then
    perform travel.add_task(p_agency, 'special_request', 'Special request: ' || left(p ->> 'request', 120), '', jsonb_build_object('customer_id', cu, 'booking_id', bk, 'special_id', sid), now() + interval '1 day', case when cat in ('medical', 'accessibility', 'dietary') then 'high' else 'normal' end);
  end if;
  return jsonb_build_object('ok', true, 'special_id', sid, 'status', 'noted, not confirmed yet');
end $$;
create or replace function travel.answer_special(p_special uuid, p_status text, p_answer text default '', p_user uuid default null, p_actor text default 'staff') returns jsonb
language plpgsql as $$
declare s travel.special_requests%rowtype; cu travel.customers%rowtype;
begin
  update travel.special_requests set status = p_status, answer = left(coalesce(p_answer, ''), 500), told_customer = told_customer or p_status in ('confirmed', 'declined'), updated_at = now() where id = p_special and status <> p_status returning * into s;
  if not found then return '{"ok": false}'; end if;
  select * into cu from travel.customers where id = s.customer_id;
  if p_status in ('confirmed', 'declined') then
    perform travel.queue_message(coalesce((select conversation_id from travel.bookings where id = s.booking_id), travel.open_chat(s.customer_id)),
      travel.tpl(s.agency_id, 'special_' || p_status, cu.lang, jsonb_build_object('request', s.request, 'answer', case when p_actor = 'staff' and btrim(coalesce(p_answer, '')) <> '' then ' ' || btrim(p_answer) || '.' else '' end)), 'status', jsonb_build_object('booking_id', s.booking_id, 'special_id', s.id), p_user);
    update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = s.agency_id and kind = 'special_request' and status = 'open' and ref ->> 'special_id' = s.id::text;
  end if;
  perform travel.log_event(s.agency_id, 'special_' || p_status, p_actor, s.request, jsonb_build_object('customer_id', s.customer_id, 'booking_id', s.booking_id), p_user);
  return '{"ok": true}';
end $$;

-- ---- payments --------------------------------------------------------------------------------------------------------------------
-- {booking_id, direction, method, amount, currency, reference, note, status, proof_file_id, proof_reading, provider_ref, pay_url, supplier_id, paid_at}
create or replace function travel.record_payment(p_agency uuid, p jsonb, p_user uuid default null) returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; r numeric; pid uuid; cur text; amt numeric := travel.as_num(p ->> 'amount'); dir text := coalesce(p ->> 'direction', 'in'); st text := coalesce(p ->> 'status', 'received'); cu travel.customers%rowtype; m jsonb;
begin
  select * into b from travel.bookings where id = (p ->> 'booking_id')::uuid and agency_id = p_agency for update;
  if not found then return '{"ok": false, "reason": "no_such_booking"}'; end if;
  if amt is null or amt <= 0 then return '{"ok": false, "reason": "bad_amount"}'; end if;
  cur := upper(coalesce(nullif(p ->> 'currency', ''), b.currency)); r := travel.fx(p_agency, cur, b.currency);
  if r is null then return jsonb_build_object('ok', false, 'reason', 'no_exchange_rate', 'currency', cur); end if;
  m := travel.booking_money(b.id);
  if dir = 'refund' and round(amt * r, 2) > (m ->> 'paid')::numeric - (m ->> 'refunded')::numeric then return '{"ok": false, "reason": "more_than_was_paid"}'; end if;
  insert into travel.payments (agency_id, booking_id, customer_id, supplier_id, direction, kind, method, amount, currency, fx_rate, amount_booking, status, reference, proof_file_id, proof_reading, provider_ref, pay_url, note, recorded_by, checked_by, paid_at)
  values (p_agency, b.id, b.customer_id, (p ->> 'supplier_id')::uuid, dir, case dir when 'refund' then 'refund' when 'out' then 'supplier' else case when (m ->> 'paid')::numeric = 0 and amt * r < b.total then 'deposit' when amt * r >= (m ->> 'balance')::numeric then 'balance' else 'payment' end end,
          coalesce(p ->> 'method', 'bank_transfer'), amt, cur, r, round(amt * r, 2), st, coalesce(p ->> 'reference', ''), (p ->> 'proof_file_id')::uuid, p -> 'proof_reading', nullif(p ->> 'provider_ref', ''), nullif(p ->> 'pay_url', ''), coalesce(p ->> 'note', ''), p_user,
          case when st = 'received' then p_user end, coalesce((p ->> 'paid_at')::timestamptz, now()))
  returning id into pid;
  if st = 'to_check' then
    perform travel.add_task(p_agency, 'payment_check', 'Check a transfer for ' || b.number, travel.money(amt, cur), jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id, 'payment_id', pid, 'conversation_id', b.conversation_id), now() + interval '4 hours', 'high');
    perform travel.log_event(p_agency, 'payment_to_check', 'customer', b.number || ' · ' || travel.money(amt, cur), jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'amount', amt, 'currency', cur));
  elsif st = 'received' then perform travel.payment_in(pid, p_user); end if;
  return jsonb_build_object('ok', true, 'payment_id', pid, 'money', travel.booking_money(b.id));
end $$;
-- the money is in (typed by staff, a transfer checked, or the card provider's signed notice)
create or replace function travel.payment_in(p_payment uuid, p_user uuid default null) returns void
language plpgsql as $$
declare pm travel.payments%rowtype; b travel.bookings%rowtype; lang text;
begin
  select * into pm from travel.payments where id = p_payment; select * into b from travel.bookings where id = pm.booking_id;
  perform travel.log_event(pm.agency_id, case pm.direction when 'in' then 'payment_received' when 'refund' then 'refund_paid' else 'supplier_paid' end, case when p_user is null then 'system' else 'staff' end, b.number || ' · ' || travel.money(pm.amount, pm.currency),
    jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'amount', pm.amount, 'currency', pm.currency), p_user);
  perform travel.queue_sync(pm.agency_id, 'payment', pm.id);
  if pm.direction = 'in' then
    select c.lang into lang from travel.customers c where c.id = b.customer_id;
    perform travel.tell_booking(b.id, 'payment_received', jsonb_build_object('amount', travel.money(pm.amount, pm.currency, lang), 'balance', travel.money(greatest(0, (travel.booking_money(b.id) ->> 'balance')::numeric), b.currency, lang)));
    perform travel.booking_refresh(b.id, p_user);
  end if;
end $$;
create or replace function travel.check_payment(p_payment uuid, p_ok boolean, p_reason text default '', p_user uuid default null, p_amount numeric default null) returns jsonb
language plpgsql as $$
declare pm travel.payments%rowtype; begin
  select * into pm from travel.payments where id = p_payment and status in ('to_check', 'link_sent') for update;
  if not found then return '{"ok": false, "reason": "already_checked"}'; end if;
  if p_amount is not null and p_amount > 0 then update travel.payments set amount = p_amount, amount_booking = round(p_amount * fx_rate, 2) where id = p_payment; end if;
  update travel.payments set status = case when p_ok then 'received' else 'rejected' end, checked_by = p_user, paid_at = case when p_ok then now() else paid_at end, note = case when p_ok then note else left(coalesce(p_reason, ''), 300) end where id = p_payment;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = pm.agency_id and kind = 'payment_check' and status = 'open' and ref ->> 'payment_id' = p_payment::text;
  if p_ok then perform travel.payment_in(p_payment, p_user);
  else perform travel.tell_booking(pm.booking_id, 'payment_rejected', jsonb_build_object('reason', coalesce(nullif(p_reason, ''), '—'))); end if;
  return '{"ok": true}';
end $$;
create or replace function travel.issue_invoice(p_booking uuid) returns jsonb
language plpgsql as $$
declare b travel.bookings%rowtype; cu travel.customers%rowtype; v travel.invoices%rowtype;
begin
  select * into b from travel.bookings where id = p_booking; select * into cu from travel.customers where id = b.customer_id;
  select * into v from travel.invoices where booking_id = p_booking and status = 'issued' and total = b.total;
  if found then return jsonb_build_object('ok', true, 'id', v.id, 'number', v.number, 'token', v.token, 'already', true); end if;
  update travel.invoices set status = 'void' where booking_id = p_booking and status = 'issued';
  -- the lines carry their share of any discount, so they add up to what is paid
  insert into travel.invoices (agency_id, booking_id, number, due_on, currency, total, bill_to, lines)
  select b.agency_id, b.id, travel.next_number(b.agency_id, 'INV'), b.balance_due_on, b.currency, b.total, jsonb_build_object('name', cu.name, 'phone', cu.phone, 'email', cu.email),
         coalesce(jsonb_agg(jsonb_build_object('title', i.title, 'title_ar', i.title_ar, 'qty', i.qty, 'start_date', i.start_date, 'amount', i.price) order by i.position), '[]')
           || case when b.total <> coalesce(sum(i.price), 0) then jsonb_build_array(jsonb_build_object('title', 'Discount / rounding', 'title_ar', 'خصم / تقريب', 'qty', 1, 'amount', b.total - coalesce(sum(i.price), 0))) else '[]'::jsonb end
    from travel.booking_items i where i.booking_id = p_booking and i.status <> 'cancelled' returning * into v;
  return jsonb_build_object('ok', true, 'id', v.id, 'number', v.number, 'token', v.token);
end $$;

-- ---- documents: who still owes us what ----------------------------------------------------------------------------------------------
create or replace function travel.doc_checklist(p_booking uuid) returns jsonb
language sql stable as $$
  with b as (select x.*, coalesce((select country from travel.destinations d join travel.packages p on p.destination_id = d.id where p.id = x.package_id),
                                  (select d.country from travel.booking_items i join travel.products p on p.id = i.product_id join travel.destinations d on d.id = p.destination_id where i.booking_id = x.id order by i.position limit 1)) as country
               from travel.bookings x where x.id = p_booking),
  need as (
    select distinct on (t.id, r.doc_kind) t.id as traveler_id, t.position, coalesce(nullif(t.full_name, ''), 'Traveler ' || (t.position + 1)) as traveler, r.doc_kind, r.note, b.start_date - r.days_before as due
      from b join travel.booking_travelers t on t.booking_id = b.id
      join travel.doc_requirements r on r.agency_id = b.agency_id and r.active and (r.trip_type is null or r.trip_type = b.trip_type) and (r.country is null or r.country = b.country)
     where r.applies_to = 'all' or (r.applies_to = 'adults' and t.kind = 'adult') or (r.applies_to = 'children' and t.kind <> 'adult') or (r.applies_to = 'lead' and t.is_lead)
        or (r.applies_to = 'women_under_45' and t.gender = 'f' and t.birth_date > b.start_date - interval '45 years')
     order by t.id, r.doc_kind, r.trip_type nulls last),
  st as (
    select n.*, d.id as document_id, coalesce(d.status, 'missing') as status, d.warnings, d.reject_reason from need n left join lateral (
      select * from travel.documents d where d.booking_id = p_booking and d.traveler_id = n.traveler_id and d.kind = n.doc_kind and d.direction = 'in' order by (d.status = 'verified') desc, d.created_at desc limit 1) d on true)
  select jsonb_build_object('needed', count(*), 'received', count(*) filter (where status in ('received', 'verified')), 'verified', count(*) filter (where status = 'verified'), 'missing', count(*) filter (where status in ('missing', 'rejected')),
    'items', coalesce(jsonb_agg(jsonb_build_object('traveler_id', traveler_id, 'traveler', traveler, 'kind', doc_kind, 'status', status, 'document_id', document_id, 'note', note, 'due', due, 'warnings', warnings, 'reject_reason', reject_reason) order by position, doc_kind), '[]'),
    'unassigned', (select count(*) from travel.documents where booking_id = p_booking and traveler_id is null and direction = 'in' and kind not in ('receipt'))) from st
$$;
create or replace function travel.doc_name(p_kind text, p_lang text) returns text language sql immutable as $$
  select coalesce((case when p_lang = 'ar' then '{"passport":"جواز السفر","photo":"الصورة الشخصية","national_id":"البطاقة","visa":"التأشيرة","ticket":"التذكرة","voucher":"قسيمة الفندق","insurance":"التأمين","receipt":"إيصال الدفع","birth_certificate":"شهادة الميلاد","marriage_certificate":"قسيمة الزواج","vaccination":"شهادة التطعيم","permit":"التصريح"}'
    else '{"passport":"passport","photo":"personal photo","national_id":"national ID","visa":"visa","ticket":"ticket","voucher":"hotel voucher","insurance":"insurance","receipt":"payment receipt","birth_certificate":"birth certificate","marriage_certificate":"marriage certificate","vaccination":"vaccination certificate","permit":"permit"}' end)::jsonb ->> p_kind, p_kind) $$;
create or replace function travel.missing_docs_text(p_booking uuid, p_lang text) returns text language sql stable as $$
  select string_agg('• ' || travel.doc_name(x ->> 'kind', p_lang) || ' — ' || case when p_lang = 'ar' then replace(x ->> 'traveler', 'Traveler', 'المسافر') else x ->> 'traveler' end, E'\n') from jsonb_array_elements(travel.doc_checklist(p_booking) -> 'items') x where x ->> 'status' in ('missing', 'rejected') $$;

-- a file that came in: filed under the right booking and traveler when that is certain, otherwise left for staff
-- {customer_id, conversation_id, booking_id, traveler_id, kind, file_id, extracted, warnings}
create or replace function travel.file_document(p_agency uuid, p jsonb) returns jsonb
language plpgsql as $$
declare bk uuid := (p ->> 'booking_id')::uuid; cu uuid := (p ->> 'customer_id')::uuid; tr uuid := (p ->> 'traveler_id')::uuid; x jsonb := coalesce(p -> 'extracted', '{}'); k text := coalesce(p ->> 'kind', 'other'); did uuid; nm text := travel.norm(x ->> 'full_name'); n int; warn text[] := travel.texts(p -> 'warnings'); b travel.bookings%rowtype; ex date;
begin
  if bk is null and cu is not null then
    select id into bk from travel.bookings where customer_id = cu and agency_id = p_agency and status not in ('completed', 'cancelled') order by start_date limit 1;
  end if;
  select * into b from travel.bookings where id = bk and agency_id = p_agency;
  if b.id is not null and tr is null and k in ('passport', 'photo', 'national_id', 'visa', 'birth_certificate', 'vaccination') then
    -- the same passport number, then the same name, then the only traveler still without this document
    select id into tr from travel.booking_travelers where booking_id = bk and passport_no is not null and passport_no = upper(x ->> 'number') limit 1;
    if tr is null and nm <> '' then
      select id into tr from (select t.id, (select count(*) from regexp_split_to_table(travel.norm(t.full_name), ' ') w where length(w) > 1 and ' ' || nm || ' ' like '% ' || w || ' %') as hits, cardinality(regexp_split_to_array(travel.norm(t.full_name), ' ')) as words
                                from travel.booking_travelers t where t.booking_id = bk and t.full_name <> '') s where hits >= least(2, words) order by hits desc limit 1;
    end if;
    if tr is null and k = 'passport' then
      select count(*), min(t.id::text)::uuid into n, tr from travel.booking_travelers t where t.booking_id = bk and t.full_name = '' and not exists (select 1 from travel.documents d where d.traveler_id = t.id and d.kind = k and d.status <> 'rejected')
         and (x ->> 'birth_date' is null or (t.kind = 'adult') = (travel.as_date(x ->> 'birth_date') <= b.start_date - interval '12 years'));
      if n <> 1 then tr := null; end if;
    end if;
  end if;
  ex := travel.as_date(x ->> 'expiry_date');
  -- somebody else's passport under this traveler: both names in Latin letters, and not one word in common
  if tr is not null and k in ('passport', 'visa', 'national_id') and nm ~ '[a-z]{2}' and exists (select 1 from travel.booking_travelers t where t.id = tr and travel.norm(t.full_name) ~ '[a-z]{2}'
       and not exists (select 1 from regexp_split_to_table(travel.norm(t.full_name), ' ') w where length(w) > 1 and ' ' || nm || ' ' like '% ' || w || ' %')) then warn := warn || 'name_differs'::text; end if;
  if k = 'passport' and ex is not null and b.id is not null and ex < b.end_date + interval '6 months' then warn := warn || 'expires_within_6_months_of_return'::text; end if;
  if k = 'passport' and ex is not null and ex < current_date then warn := warn || 'expired'::text; end if;
  insert into travel.documents (agency_id, customer_id, booking_id, traveler_id, conversation_id, kind, file_id, extracted, warnings) values (p_agency, coalesce(cu, b.customer_id), b.id, tr, (p ->> 'conversation_id')::uuid, k, (p ->> 'file_id')::uuid, x, warn) returning id into did;
  if tr is not null and k = 'passport' and not 'name_differs' = any (warn) then
    -- filled in from the document, waiting for a person to compare them (verified_at stays empty)
    update travel.booking_travelers set full_name = coalesce(nullif(full_name, ''), x ->> 'full_name'), passport_no = coalesce(upper(nullif(x ->> 'number', '')), passport_no), passport_expiry = coalesce(ex, passport_expiry), birth_date = coalesce(birth_date, travel.as_date(x ->> 'birth_date')),
           nationality = coalesce(nullif(nationality, ''), x ->> 'nationality'), gender = coalesce(gender, case lower(left(x ->> 'sex', 1)) when 'm' then 'm' when 'f' then 'f' end), visa_status = case when visa_status = 'not_started' then 'collecting' else visa_status end, verified_at = null where id = tr;
  end if;
  perform travel.add_task(p_agency, 'documents', 'Check a document: ' || travel.doc_name(k, 'en') || coalesce(' · ' || b.number, ''), array_to_string(warn, ', '), jsonb_build_object('customer_id', coalesce(cu, b.customer_id), 'booking_id', b.id, 'document_id', did), now() + interval '1 day');
  perform travel.log_event(p_agency, 'document_received', 'customer', travel.doc_name(k, 'en') || coalesce(' · ' || b.number, ''), jsonb_build_object('customer_id', coalesce(cu, b.customer_id), 'booking_id', b.id, 'conversation_id', p -> 'conversation_id', 'kind', k));
  return jsonb_build_object('ok', true, 'document_id', did, 'booking', b.number, 'traveler', (select full_name from travel.booking_travelers where id = tr), 'filed_under_traveler', tr is not null, 'warnings', to_jsonb(warn),
                            'still_missing', case when b.id is not null then travel.doc_checklist(b.id) -> 'missing' end);
end $$;
create or replace function travel.check_document(p_doc uuid, p_ok boolean, p_reason text default '', p_user uuid default null) returns jsonb
language plpgsql as $$
declare d travel.documents%rowtype; lang text;
begin
  update travel.documents set status = case when p_ok then 'verified' else 'rejected' end, reject_reason = case when p_ok then null else left(p_reason, 300) end, checked_by = p_user, checked_at = now() where id = p_doc returning * into d;
  if not found then return '{"ok": false}'; end if;
  update travel.tasks set status = 'done', done_at = now(), done_by = p_user where agency_id = d.agency_id and kind = 'documents' and status = 'open' and ref ->> 'document_id' = d.id::text;
  -- a person compared them: what the passport says is now what the trip says (it may have been held back when the name looked wrong)
  if p_ok and d.kind = 'passport' and d.traveler_id is not null then
    update travel.booking_travelers set verified_at = now(), verified_by = p_user, passport_no = coalesce(upper(nullif(d.extracted ->> 'number', '')), passport_no), passport_expiry = coalesce(travel.as_date(d.extracted ->> 'expiry_date'), passport_expiry) where id = d.traveler_id;
  end if;
  if not p_ok and d.customer_id is not null then
    select c.lang into lang from travel.customers c where c.id = d.customer_id;
    perform travel.queue_message(coalesce(d.conversation_id, travel.open_chat(d.customer_id)), travel.tpl(d.agency_id, 'document_rejected', lang, jsonb_build_object('document', travel.doc_name(d.kind, lang), 'reason', coalesce(nullif(p_reason, ''), '—'))), 'status', jsonb_build_object('booking_id', d.booking_id), p_user);
  end if;
  perform travel.log_event(d.agency_id, case when p_ok then 'document_verified' else 'document_rejected' end, 'staff', travel.doc_name(d.kind, 'en'), jsonb_build_object('customer_id', d.customer_id, 'booking_id', d.booking_id, 'kind', d.kind), p_user);
  return '{"ok": true}';
end $$;

-- ---- /t/<token>: the customer's trip page ---------------------------------------------------------------------------------------------
create or replace function travel.trip_view(p_token text) returns jsonb
language sql stable security definer set search_path = travel, pg_temp as $$
  select jsonb_build_object('id', b.id, 'agency_id', b.agency_id, 'number', b.number, 'title', b.title, 'status', b.status, 'trip_type', b.trip_type, 'start_date', b.start_date, 'end_date', b.end_date, 'adults', b.adults, 'child_ages', to_jsonb(b.child_ages), 'itinerary', b.itinerary, 'rating', b.rating,
    'emergency_contact', b.emergency_contact, 'customer', c.name, 'lang', c.lang, 'money', travel.booking_money(b.id) - array['cost', 'profit', 'supplier_paid', 'supplier_owed'],
    -- a card link the agency made and nobody has paid yet
    'pay', (select jsonb_build_object('url', y.pay_url, 'amount', y.amount, 'currency', y.currency) from travel.payments y where y.booking_id = b.id and y.status = 'link_sent' and y.pay_url is not null and y.created_at > now() - interval '3 days' order by y.created_at desc limit 1),
    'agency', jsonb_build_object('name', ag.name, 'name_ar', ag.name_ar, 'profile', ag.profile), 'timezone', ag.timezone,
    'image', (select images[1] from travel.packages where id = b.package_id), 'hotels', (select religious -> 'hotels' from travel.packages where id = b.package_id),
    'items', (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('kind', i.kind, 'title', i.title, 'title_ar', nullif(i.title_ar, ''), 'details', nullif(i.details, ''), 'start_date', i.start_date, 'end_date', i.end_date, 'nights', i.nights, 'qty', i.qty, 'meal_plan', i.meal_plan, 'status', i.status, 'ref', case when i.status = 'confirmed' then nullif(i.confirmation_ref, '') end,
                'driver', nullif(i.driver, ''), 'pickup', nullif(i.pickup, ''), 'address', p.attributes ->> 'address', 'image', p.images[1], 'depart_at', f.depart_at, 'arrive_at', f.arrive_at, 'baggage', nullif(f.baggage, ''))) order by i.start_date, i.position)
                from travel.booking_items i left join travel.products p on p.id = i.product_id left join travel.flight_fares f on f.id = i.fare_id where i.booking_id = b.id and i.status <> 'cancelled'),
    'travelers', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.full_name, 'kind', t.kind) order by t.position) from travel.booking_travelers t where t.booking_id = b.id),
    'special', (select jsonb_agg(jsonb_build_object('request', s.request, 'status', s.status, 'answer', s.answer) order by s.created_at) from travel.special_requests s where s.booking_id = b.id),
    'documents', travel.doc_checklist(b.id),
    'issued', (select jsonb_agg(jsonb_build_object('id', d.id, 'kind', d.kind, 'name', f.name) order by d.created_at) from travel.documents d join travel.files f on f.id = d.file_id where d.booking_id = b.id and d.direction = 'out' and d.shared and f.bytes is not null))
    from travel.bookings b join travel.customers c on c.id = b.customer_id join travel.agencies ag on ag.id = b.agency_id where b.token = p_token
$$;
create or replace function travel.rate_trip(p_token text, p_rating int, p_note text) returns jsonb
language plpgsql security definer set search_path = travel, pg_temp as $$
declare b travel.bookings%rowtype;
begin
  update travel.bookings set rating = p_rating, rating_note = left(p_note, 1000) where token = p_token and status in ('travelling', 'completed') and p_rating between 1 and 5 returning * into b;
  if not found then return '{"ok": false}'; end if;
  perform travel.log_event(b.agency_id, 'rating', 'customer', b.number || ' · ' || p_rating || '/5', jsonb_build_object('customer_id', b.customer_id, 'booking_id', b.id, 'number', b.number, 'rating', p_rating));
  if p_rating <= 3 then perform travel.add_task(b.agency_id, 'follow_up', 'Call about a ' || p_rating || '/5 trip: ' || b.number, p_note, jsonb_build_object('booking_id', b.id, 'customer_id', b.customer_id), now() + interval '1 day', 'high'); end if;
  return '{"ok": true}';
end $$;
