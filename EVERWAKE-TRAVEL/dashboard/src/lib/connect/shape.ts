// What the agency's own system can give us, in one plain shape, and how their columns find their place in it.
// Nothing here touches a database or the network, so all of it is covered by test/connect.test.mts.
export type Row = Record<string, unknown>;
export type Field = { k: string; en: string; ar: string; must?: boolean; also?: string[] };
export type Entity = 'destinations' | 'suppliers' | 'hotels' | 'rooms' | 'services' | 'rates' | 'availability' | 'flights' | 'packages' | 'departures' | 'customers' | 'bookings';
/** one line of a connector's mapping: which table of theirs, which rows, and which of their fields is which of ours */
export type Mapping = { entity: Entity; source: string; fields: Record<string, string>; filter?: unknown[]; list?: string };
const F = (k: string, en: string, ar: string, also: string[] = [], must = false): Field => ({ k, en, ar, also, must });
const ID = (also: string[] = []) => F('id', 'Their code', 'الكود لديهم', ['id', 'code', 'ref', 'reference', 'الكود', 'كود', 'رقم', ...also]);
const NAME = (also: string[] = []) => F('name', 'Name', 'الاسم', ['name', 'title', 'الاسم', 'اسم', ...also], true);
const NAME_AR = F('name_ar', 'Name in Arabic', 'الاسم بالعربية', ['name ar', 'arabic name', 'name arabic', 'الاسم بالعربي', 'الاسم العربي']);
const PLACE = F('destination', 'City or destination', 'المدينة أو الوجهة', ['destination', 'city', 'location', 'area', 'المدينة', 'الوجهة', 'المنطقة']); const LAND = F('country', 'Country code', 'كود الدولة', ['country', 'country code', 'الدولة', 'البلد']);
const CUR = F('currency', 'Currency', 'العملة', ['currency', 'cur', 'ccy', 'العملة', 'عملة']); const ON = F('active', 'In use', 'مستخدم', ['active', 'enabled', 'status', 'نشط']);
const HOTEL = F('hotel_id', 'Hotel (code or name)', 'الفندق (الكود أو الاسم)', ['hotel', 'hotel id', 'hotel code', 'hotel name', 'property', 'الفندق', 'اسم الفندق', 'كود الفندق'], true); const ROOM = F('room_id', 'Room (code or name)', 'الغرفة (الكود أو الاسم)', ['room', 'room id', 'room type', 'room name', 'room category', 'نوع الغرفة', 'الغرفة']);
const FROM = F('valid_from', 'From', 'من', ['from', 'valid from', 'start', 'start date', 'date from', 'checkin from', 'season start', 'من', 'من تاريخ', 'بداية'], true); const TO = F('valid_to', 'To', 'إلى', ['to', 'valid to', 'end', 'end date', 'date to', 'until', 'season end', 'إلى', 'الى', 'حتى', 'إلى تاريخ', 'نهاية'], true);
const COST = F('cost', 'Your cost', 'التكلفة عليك', ['cost', 'net', 'net rate', 'net price', 'rate', 'price', 'buying price', 'التكلفة', 'السعر', 'سعر', 'نت'], true); const SELL = F('sell', 'Selling price', 'سعر البيع', ['sell', 'selling', 'selling price', 'gross', 'public price', 'سعر البيع', 'البيع']);
const MEAL = F('meal_plan', 'Meals (BB, HB, AI…)', 'الوجبات (BB, HB, AI…)', ['meal', 'meal plan', 'board', 'basis', 'meals', 'الوجبات', 'نظام الوجبات', 'الإقامة']); const PHONE = F('phone', 'Phone', 'التليفون', ['phone', 'mobile', 'tel', 'telephone', 'whatsapp', 'التليفون', 'الموبايل', 'الهاتف', 'رقم الهاتف']); const MAIL = F('email', 'Email', 'الإيميل', ['email', 'e mail', 'mail', 'الإيميل', 'البريد']);
const START = F('start_date', 'Start date', 'تاريخ البداية', ['start date', 'start', 'from', 'departure date', 'travel date', 'check in', 'تاريخ السفر', 'البداية', 'من'], true), END = F('end_date', 'End date', 'تاريخ النهاية', ['end date', 'end', 'to', 'return date', 'check out', 'تاريخ العودة', 'النهاية', 'إلى']);
const NIGHTS = F('min_nights', 'Fewest nights', 'أقل عدد ليالٍ', ['min nights', 'minimum stay', 'min stay', 'أقل ليالي']);
/** in the order they must arrive: a room needs its hotel, a price needs its room */
export const ENTITIES: Record<Entity, Field[]> = {
  destinations: [ID(), NAME(['city', 'destination']), NAME_AR, LAND, F('airports', 'Airport codes', 'أكواد المطارات', ['airport', 'airports', 'iata', 'المطار'])],
  suppliers: [ID(), NAME(['supplier', 'supplier name', 'vendor', 'المورد', 'اسم المورد']), F('kind', 'Kind', 'النوع', ['kind', 'type', 'النوع']), PHONE, MAIL, F('city', 'City', 'المدينة', ['city', 'المدينة']), F('payment_terms', 'Payment terms', 'شروط الدفع', ['payment terms', 'terms', 'شروط الدفع'])],
  hotels: [ID(['hotel code', 'hotel id']), NAME(['hotel', 'hotel name', 'property', 'الفندق', 'اسم الفندق']), NAME_AR, PLACE, LAND, F('stars', 'Stars', 'النجوم', ['stars', 'star', 'rating', 'category', 'النجوم', 'التصنيف']), F('address', 'Address', 'العنوان', ['address', 'العنوان']), F('facilities', 'Facilities', 'المرافق', ['facilities', 'amenities', 'المرافق', 'الخدمات']), F('description', 'Description', 'الوصف', ['description', 'about', 'الوصف']), F('images', 'Photo links', 'روابط الصور', ['images', 'photos', 'image', 'الصور']), F('distance_to_haram_m', 'Metres to the Haram', 'المسافة إلى الحرم بالمتر', ['distance to haram', 'haram', 'المسافة من الحرم']), ON],
  rooms: [ID(['room code', 'room id']), HOTEL, NAME(['room', 'room type', 'room name', 'نوع الغرفة', 'الغرفة']), F('max_adults', 'Adults', 'بالغون', ['adults', 'max adults', 'pax', 'بالغين', 'الأفراد']), F('max_children', 'Children', 'أطفال', ['children', 'max children', 'أطفال']), F('beds', 'Beds', 'الأسرّة', ['beds', 'bedding', 'الأسرة']), F('view', 'View', 'الإطلالة', ['view', 'الإطلالة'])],
  services: [ID(), NAME(['service', 'service name', 'tour', 'activity', 'الخدمة', 'اسم الخدمة']), NAME_AR, F('kind', 'Kind (transfer, activity, meal, visa, insurance, extra)', 'النوع (transfer, activity, meal, visa, insurance, extra)', ['kind', 'type', 'النوع']), PLACE, LAND, F('vehicle', 'Vehicle', 'المركبة', ['vehicle', 'car', 'السيارة']), F('max_pax', 'Most people', 'أقصى عدد', ['max pax', 'capacity', 'السعة']), F('description', 'Description', 'الوصف', ['description', 'الوصف']), ON],
  rates: [ID(['rate code', 'rate id']), { ...HOTEL, must: false }, F('service_id', 'or service (code or name)', 'أو الخدمة (الكود أو الاسم)', ['service', 'service id', 'service name', 'الخدمة']), ROOM, MEAL, FROM, TO, COST, SELL, CUR, F('basis', 'Priced per', 'السعر لكل', ['per', 'price per', 'unit']), F('single_cost', 'Cost for a single', 'تكلفة الفرد المنفرد', ['single', 'single supplement', 'sgl', 'سنجل']), F('extra_adult_cost', 'Extra adult', 'فرد إضافي', ['extra adult', 'extra bed', 'سرير إضافي', 'فرد إضافي']), NIGHTS, F('release_days', 'Release days', 'أيام الإغلاق قبل الوصول', ['release', 'release days', 'cut off']), F('refundable', 'Refundable', 'قابل للاسترداد', ['refundable', 'مسترد']), F('cancellation', 'Cancellation', 'الإلغاء', ['cancellation', 'cancellation policy', 'الإلغاء', 'شروط الإلغاء'])],
  availability: [{ ...HOTEL, must: false }, F('service_id', 'or service (code or name)', 'أو الخدمة (الكود أو الاسم)', ['service', 'الخدمة']), ROOM, F('date', 'Day', 'اليوم', ['date', 'day', 'night', 'التاريخ', 'اليوم']), F('from', 'or from', 'أو من', ['from', 'من']), F('to', 'to', 'إلى', ['to', 'إلى', 'الى']), F('left', 'Rooms left', 'المتبقي', ['left', 'available', 'availability', 'free', 'rooms', 'allotment', 'المتاح', 'المتبقي'], true), F('stop_sale', 'Stop sale', 'إيقاف البيع', ['stop sale', 'stop', 'closed', 'إيقاف البيع'])],
  flights: [ID(), F('airline', 'Airline', 'شركة الطيران', ['airline', 'carrier', 'الشركة', 'شركة الطيران', 'الطيران'], true), F('flight_no', 'Flight number', 'رقم الرحلة', ['flight', 'flight no', 'flight number', 'رقم الرحلة']), F('origin', 'From airport', 'من مطار', ['origin', 'from', 'departure airport', 'من'], true), F('destination', 'To airport', 'إلى مطار', ['destination', 'to', 'arrival airport', 'إلى', 'الى'], true), F('depart_at', 'Leaves at', 'موعد الإقلاع', ['departure', 'depart', 'departure time', 'std', 'الإقلاع', 'موعد الإقلاع'], true), F('arrive_at', 'Lands at', 'موعد الوصول', ['arrival', 'arrive', 'arrival time', 'sta', 'الوصول', 'موعد الوصول'], true), COST, SELL, CUR, F('child_cost', 'Cost for a child', 'تكلفة الطفل', ['child', 'chd', 'child price', 'طفل']), F('infant_cost', 'Cost for an infant', 'تكلفة الرضيع', ['infant', 'inf', 'رضيع']), F('seats_left', 'Seats left', 'المقاعد المتبقية', ['seats', 'seats left', 'available seats', 'المقاعد']), F('baggage', 'Baggage', 'الأمتعة', ['baggage', 'luggage', 'الأمتعة', 'الوزن']), F('cabin', 'Cabin', 'الدرجة', ['cabin', 'class', 'الدرجة'])],
  packages: [ID(['package code']), NAME(['package', 'program', 'programme', 'package name', 'الباقة', 'البرنامج', 'اسم البرنامج']), NAME_AR, F('type', 'Kind of trip', 'نوع الرحلة', ['type', 'kind', 'النوع']), PLACE, LAND, F('nights', 'Nights', 'الليالي', ['nights', 'duration', 'الليالي', 'عدد الليالي']), F('price', 'Price per person in a double', 'سعر الفرد في الغرفة الثنائية', ['price', 'double', 'price per person', 'dbl', 'السعر', 'ثنائي']), CUR, F('summary', 'Summary', 'ملخص', ['summary', 'description', 'الوصف']), F('inclusions', 'Included', 'يشمل', ['includes', 'inclusions', 'included', 'يشمل', 'البرنامج يشمل']), ON],
  departures: [ID(), F('package_id', 'Package (code or name)', 'الباقة (الكود أو الاسم)', ['package', 'package id', 'program', 'الباقة', 'البرنامج'], true), START, END, F('seats', 'Seats', 'المقاعد', ['seats', 'capacity', 'المقاعد', 'العدد']), F('seats_left', 'Seats left', 'المتبقي', ['seats left', 'available', 'remaining', 'المتبقي', 'المتاح']), F('price', 'Price per person in a double', 'سعر الفرد في الغرفة الثنائية', ['price', 'double', 'السعر'])],
  customers: [ID(['customer id', 'customer code']), NAME(['customer', 'customer name', 'client', 'full name', 'العميل', 'اسم العميل']), PHONE, MAIL, F('nationality', 'Nationality (code)', 'الجنسية (الكود)', ['nationality', 'الجنسية']), F('city', 'City', 'المدينة', ['city', 'المدينة']), F('tags', 'Tags', 'الوسوم', ['tags', 'group', 'segment', 'الوسوم', 'التصنيف'])],
  bookings: [ID(['booking no', 'booking id', 'file no', 'رقم الحجز']), F('customer_id', 'Customer (code)', 'العميل (الكود)', ['customer', 'customer id', 'client', 'العميل', 'كود العميل'], true), F('title', 'Title', 'العنوان', ['title', 'trip', 'description', 'package', 'الرحلة', 'البيان'], true), F('status', 'Status', 'الحالة', ['status', 'state', 'الحالة']), { ...START, must: false }, END, F('adults', 'Adults', 'البالغون', ['adults', 'pax', 'persons', 'عدد الأفراد', 'الأفراد']), F('total', 'Total', 'الإجمالي', ['total', 'amount', 'price', 'الإجمالي', 'المبلغ', 'القيمة']), F('paid', 'Paid', 'المدفوع', ['paid', 'المدفوع']), F('cost', 'Your cost', 'التكلفة', ['cost', 'net', 'التكلفة']), CUR]
};
export const ORDER = Object.keys(ENTITIES) as Entity[];
/** a hotel price list as agencies keep it: hotel, room and price on the same line */
export const PRICE_LIST: Field[] = [F('hotel', 'Hotel', 'الفندق', ['hotel', 'hotel name', 'property', 'الفندق', 'اسم الفندق'], true), PLACE, F('stars', 'Stars', 'النجوم', ['stars', 'النجوم']), F('room', 'Room', 'الغرفة', ['room', 'room type', 'room name', 'category', 'نوع الغرفة', 'الغرفة'], true), F('max_adults', 'Adults in the room', 'الأفراد في الغرفة', ['adults', 'pax', 'occupancy', 'الأفراد']), MEAL, FROM, TO, COST, SELL, CUR, F('single_cost', 'Cost for a single', 'تكلفة المنفرد', ['single', 'sgl', 'سنجل']), F('extra_adult_cost', 'Extra adult', 'فرد إضافي', ['extra adult', 'extra bed', 'سرير إضافي']), NIGHTS, F('left', 'Rooms you hold', 'الغرف المتاحة لك', ['allotment', 'rooms left', 'available', 'المتاح']), F('cancellation', 'Cancellation', 'الإلغاء', ['cancellation', 'الإلغاء'])];
export type Kind = Entity | 'pricelist';
export const fieldsOf = (k: Kind) => (k === 'pricelist' ? PRICE_LIST : ENTITIES[k]);

/** the same word however it was typed: case, accents, Arabic letter forms, dashes and doubled spaces fall away */
export const norm = (s: unknown) => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f\u0640]/g, '').toLowerCase().replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Their heading → our field. An exact word wins over a part of one, and each heading is used once. */
export function guess(headers: string[], kind: Kind): Record<string, string> {
  const out: Record<string, string> = {}, used = new Set<string>(); const H = headers.map((h) => ({ h, n: norm(h) })).filter((x) => x.n); const fields = fieldsOf(kind); const words = (f: Field) => [f.k.replaceAll('_', ' '), f.en, f.ar, ...(f.also ?? [])].map(norm).filter(Boolean);
  for (const f of fields) { const w = words(f); const hit = w.map((x) => H.find((y) => !used.has(y.h) && y.n === x)).find(Boolean); if (hit) { out[f.k] = hit.h; used.add(hit.h); } }
  // "Net rate EUR": a longer heading that contains one of the field's words of four letters or more
  for (const f of fields) if (!out[f.k]) { const w = words(f).filter((x) => x.length >= 4); const hit = H.find((y) => !used.has(y.h) && w.some((x) => ` ${y.n} `.includes(` ${x} `))); if (hit) { out[f.k] = hit.h; used.add(hit.h); } }
  return out;
}
/** Where a value sits: "name", "address.city", "lines[0].price", Odoo's "partner_id.name", or a fixed "=USD". */
export function at(row: Row, path: string): unknown {
  if (!path) return null; if (path.startsWith('=')) return path.slice(1); if (path in row) return tidy(row[path]);
  let v: unknown = row; for (const p of path.split(/\.|\[(\d+)\]/).filter(Boolean)) { if (v == null || v === false) return null; if (Array.isArray(v)) { if (p === 'id' && v.length === 2 && typeof v[1] === 'string') v = v[0]; else if (p === 'name' && v.length === 2 && typeof v[1] === 'string') v = v[1]; else v = v[Number(p)]; } else if (typeof v === 'object') v = (v as Row)[p]; else return null; }
  return tidy(v);
}
// Odoo writes "nothing" as false, and a link to another record as [7, "Name"]
function tidy(v: unknown): unknown { if (v == null || v === false || v === '') return null; if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString(); if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'string') return v[0]; return v; }
const DATES = new Set(['valid_from', 'valid_to', 'start_date', 'end_date', 'date', 'from', 'to']), NUMBERS = new Set(['cost', 'sell', 'single_cost', 'extra_adult_cost', 'child_cost', 'infant_cost', 'price', 'total', 'paid', 'left', 'seats', 'seats_left', 'stars', 'nights', 'adults', 'max_adults', 'max_children', 'min_nights', 'release_days', 'max_pax', 'distance_to_haram_m']), MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const western = (s: string) => s.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0));
/** 2027-01-15, 15/01/2027, 15-1-27, 15 Jan 2027, or Excel's own day number. Day before month, as it is written here. */
export function isoDate(v: unknown): string | null {
  if (v == null || v === '') return null; if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10); const s = western(String(v)).trim(); let y: number, m: number, d: number; let k = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (k) [y, m, d] = [+k[1], +k[2], +k[3]]; else if ((k = /^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{2}|\d{4})$/.exec(s))) [d, m, y] = [+k[1], +k[2], +k[3]]; else if ((k = /^(\d{1,2})[-/ ]([A-Za-z]{3})[a-z]*\.?[-/, ]+(\d{2}|\d{4})$/.exec(s))) { d = +k[1]; m = MONTHS.indexOf(k[2].toLowerCase()) + 1; y = +k[3]; } else if (/^\d{5}$/.test(s) && +s > 36525 && +s < 73050) return new Date(Date.UTC(1899, 11, 30) + +s * 864e5).toISOString().slice(0, 10); else return null;
  if (y < 100) y += 2000; const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
}
/** "1,250.50", "1.250,50", "EGP 12 500" or "٣٥٠" as a number; anything else stays empty rather than becoming a wrong price */
export function number(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null; if (v == null) return null; let s = western(String(v)).replace(/٫/g, '.').replace(/٬/g, ',').replace(/[\s\u00a0\u202f]|[A-Za-z$€£﷼]+\.?|[\u0600-\u06ff]+\.?/g, ''); if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const c = s.lastIndexOf(','), p = s.lastIndexOf('.'); if (c >= 0 && p >= 0) s = c > p ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''); else if (c >= 0) s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.'); else if ((s.match(/\./g) ?? []).length > 1) s = s.replace(/\./g, '');
  const n = Number(s); return Number.isFinite(n) ? n : null;
}
function value(k: string, v: unknown): unknown { if (v == null) return null; if (DATES.has(k)) return isoDate(v) ?? String(v); if (NUMBERS.has(k)) return number(v) ?? String(v); if (k === 'depart_at' || k === 'arrive_at') return moment(v); return typeof v === 'object' ? v : String(v).trim(); }
// "15/01/2027 08:30" → "2027-01-15 08:30"
function moment(v: unknown): unknown { if (v instanceof Date) return v.toISOString(); const s = western(String(v)).trim(); const k = /^(\S+(?: [A-Za-z]{3,9} \d{2,4})?)[ T]+(\d{1,2}:\d{2}.*)$/.exec(s); if (!k) return s; const d = isoDate(k[1]); return d ? `${d} ${k[2]}` : s; }
export const key = (...parts: unknown[]) => parts.map((p) => norm(p).replace(/ /g, '-')).filter(Boolean).join('|').slice(0, 180);
/** the row's number in the file, when it came from one: errors name it */
const lineOf = (r: Row) => (Object.prototype.propertyIsEnumerable.call(r, 'line') ? undefined : (r as { line?: number }).line);
/** their rows in our words. A row without a code of its own gets one made of what identifies it, the same on every import. */
export function mapRows(rows: Row[], m: { entity: Entity; fields: Record<string, string> }, byName = false): Row[] {
  return rows.map((r) => {
    const o: Row = {}; if (typeof lineOf(r) === 'number') o.line = lineOf(r); for (const f of ENTITIES[m.entity]) { const v = m.fields[f.k] ? value(f.k, at(r, m.fields[f.k])) : null; if (v != null && v !== '') o[f.k] = v; }
    if (byName) { for (const k of ['hotel_id', 'service_id', 'package_id'] as const) if (o[k] != null) o[k] = key(o[k]); if (o.room_id != null) o.room_id = key(o.hotel_id, o.room_id); }
    if (o.id == null && m.entity !== 'availability') o.id = m.entity === 'rooms' ? key(o.hotel_id, o.name) : m.entity === 'rates' ? key(o.hotel_id ?? o.service_id, o.room_id, o.meal_plan, o.valid_from, o.valid_to) : m.entity === 'flights' ? key(o.airline, o.flight_no, o.origin, o.destination, o.depart_at) : m.entity === 'departures' ? key(o.package_id, o.start_date) : m.entity === 'customers' ? key(o.phone ?? o.email ?? o.name) : m.entity === 'bookings' ? key(o.customer_id, o.title, o.start_date) : key(o.name);
    else if (o.id != null) o.id = byName ? (['hotels', 'services', 'packages'].includes(m.entity) && !m.fields.id ? key(o.name) : String(o.id)) : String(o.id);
    return o;
  });
}
/** one price list becomes hotels, rooms, prices and (when given) the rooms held */
export function expandPriceList(rows: Row[], fields: Record<string, string>): { hotels: Row[]; rooms: Row[]; rates: Row[]; availability: Row[] } {
  const hotels = new Map<string, Row>(), rooms = new Map<string, Row>(), rates: Row[] = [], availability: Row[] = []; let last = '';   // a merged hotel cell is written once and left empty below
  for (const r of rows) {
    const g = (k: string) => (fields[k] ? value(k, at(r, fields[k])) : null); const hotel = String(g('hotel') ?? last).trim(); if (!hotel) continue; last = hotel; const h = key(hotel); const room = String(g('room') ?? '').trim();
    if (!hotels.has(h)) hotels.set(h, { id: h, name: hotel, destination: g('destination'), stars: g('stars') }); const rid = room ? key(h, room) : null;
    if (rid && !rooms.has(rid)) rooms.set(rid, { id: rid, hotel_id: h, name: room, max_adults: g('max_adults') });
    const from = g('valid_from'), to = g('valid_to'), cost = g('cost'); if (from == null && to == null && cost == null) continue;
    rates.push({ line: lineOf(r), id: key(rid ?? h, g('meal_plan'), from, to), hotel_id: h, room_id: rid, meal_plan: g('meal_plan'), currency: g('currency'), valid_from: from, valid_to: to, cost, sell: g('sell'), single_cost: g('single_cost'), extra_adult_cost: g('extra_adult_cost'), min_nights: g('min_nights'), cancellation: g('cancellation') });
    if (g('left') != null) availability.push({ line: lineOf(r), hotel_id: h, room_id: rid, from, to, left: g('left') });
  }
  return { hotels: [...hotels.values()], rooms: [...rooms.values()], rates, availability };
}
/** CSV as Excel writes it: quotes, line breaks inside a cell, commas or semicolons or tabs */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\ufeff/, ''); const first = s.slice(0, (s.indexOf('\n') + 1 || s.length + 1) - 1); const sep = [',', ';', '\t', '|'].map((c) => ({ c, n: first.split(c).length })).sort((a, b) => b.n - a.n)[0].c; const out: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; } else if (c === '"' && cell === '') q = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); out.push(row); row = []; cell = ''; } else cell += c; }
  if (cell !== '' || row.length) { row.push(cell); out.push(row); } return out.filter((r) => r.some((c) => c.trim() !== ''));
}
/** a grid becomes rows by heading. Titles above the table are skipped: the heading is the first line with most of its cells filled. */
export function table(grid: unknown[][]): { headers: string[]; rows: Row[] } {
  const full = (r: unknown[]) => r.filter((c) => c != null && String(c).trim() !== '').length; const most = Math.max(0, ...grid.slice(0, 15).map(full)); const i = Math.max(0, grid.findIndex((r) => full(r) >= Math.max(1, most * 0.6))); const seen = new Map<string, number>();
  const headers = (grid[i] ?? []).map((c, n) => { const h = String(c ?? '').trim().replace(/\s+/g, ' ') || `Column ${n + 1}`; const k = seen.get(h) ?? 0; seen.set(h, k + 1); return k ? `${h} (${k + 1})` : h; });
  return { headers, rows: grid.map((r, n) => ({ r, n: (r as { line?: number }).line ?? n + 1 })).slice(i + 1).filter((x) => full(x.r)).map((x) => Object.defineProperty(Object.fromEntries(headers.map((h, n) => [h, x.r[n] ?? null])), 'line', { value: x.n, enumerable: false }) as Row) };
}

/** a booking's parts as the lines of a sales order. A part's price is for all of it (four seats, two rooms), while an order wants the
 *  price of one: where that does not come out to the cent, the line is written once with the count in its name. The last line makes the total agree. */
export function orderLines(parts: Row[], total: unknown): { name: string; qty: number; unit: number }[] {
  const cents = (n: unknown) => Math.round(Number(n ?? 0) * 100); let sum = 0;
  const out = parts.map((l) => { const qty = Math.max(1, Math.round(Number(l.qty ?? 1)) || 1), price = cents(l.price), name = [l.title, l.start_date].filter(Boolean).join(' · '); sum += price; return price % qty === 0 ? { name, qty, unit: price / qty / 100 } : { name: `${name} × ${qty}`, qty: 1, unit: price / 100 }; });
  const gap = cents(total) - sum; if (gap) out.push({ name: gap < 0 ? 'Discount' : 'Other services', qty: 1, unit: gap / 100 }); return out;
}
