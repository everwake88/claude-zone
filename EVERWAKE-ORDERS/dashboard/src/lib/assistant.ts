import 'server-only';
import type { QrItem, QrMenuData } from '@/components/qr/QrMenu';
import { onColor, signOf } from './colour';
import { bothLanguages, cuisineName } from './cuisines';
import { deliveryTo, networkMenu, networkRestaurant, networkSearch, quoteOnline, type Delivery, type Mode, type NetworkRestaurant, type Quoted } from './network';
import type { CartRequestLine } from './qr-pricing';
import { adminClient } from './supabase/server';

// What an AI assistant can do for a customer (020): look for a restaurant,
// read its menu, price an order and hand over a filled cart. It never sees or
// asks for a name, a number, an address or a card: the customer types those on
// the restaurant's own page, and only there is an order placed.
// A Fail is written for the assistant: what is wrong, and what to do about it.

export class Fail extends Error {}
const fail = (m: string): never => { throw new Fail(m); };

export interface AskedItem { dish_id: string; quantity: number; choices?: { group: number; options: string[] }[]; note?: string }
export interface AskedOrder { restaurant_id: string; items: AskedItem[]; fulfilment: Mode; area?: string; branch_id?: string }

const norm = (t: string) => t.toLowerCase().replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
const both = (ar: string | null | undefined, en: string | null | undefined) => (en && ar && en !== ar ? `${en} (${ar})` : en || ar || '');
const minutes = (d: { eta_min?: number | null; eta_max?: number | null }) => d.eta_min != null && d.eta_max != null ? `${d.eta_min}-${d.eta_max} minutes` : null;
const num = (v: unknown) => (v == null ? null : Number(v));

export async function searchRestaurants(p: { query?: string; area?: string; latitude?: number; longitude?: number; open_now?: boolean; fulfilment?: Mode; limit?: number }, site: string) {
  const terms = [...new Set((p.query || '').split(/[\s،,]+/).filter(Boolean).slice(0, 6).flatMap(bothLanguages))];
  const here = p.latitude != null && p.longitude != null;
  const asked = !!p.area || here;
  const { total, restaurants } = await networkSearch({
    terms, area: p.area?.slice(0, 120) || null, ...(here ? { lat: p.latitude, lng: p.longitude } : {}), open_now: !!p.open_now, mode: p.fulfilment || null,
    where: 'assistants', limit: Math.min(p.limit || 6, 10) });
  return {
    total,
    restaurants: restaurants.map(r => {
      const d = r.delivery_here;
      return {
        restaurant_id: r.slug, name: both(r.name_ar, r.name_en), cuisines: r.cuisines.map(c => cuisineName(c, 'en')), about: r.about_en || r.about_ar || null,
        rating: r.rating ? { stars: Number(r.rating.stars), ratings: r.rating.count } : null, open_now: r.open,
        delivers_there: asked ? !!d?.ok : null,
        delivery: asked && d?.ok ? { fee: num(d.fee), minimum_order: num(d.min_order), time: minutes(d) } : null,
        pickup: r.pickup, prices_from: num(r.min_price), currency: r.currency,
        matching_dishes: r.dishes.slice(0, 5).map(x => ({ name: both(x.name_ar, x.name_en), price: num(x.price) })), page_url: `${site}/eat/${r.slug}`
      };
    })
  };
}

const restaurantOr = async (id: string) => await networkRestaurant(id.trim().toLowerCase(), 'assistants')
  || fail('No restaurant with this restaurant_id takes orders through assistants. Use search_restaurants to get a valid one.');
const branchList = (r: NetworkRestaurant, mode?: Mode) => r.branches.filter(b => !mode || b[mode]).map(b => `${b.code} = ${both(b.name_ar, b.name_en)}`).join('; ');
const areaList = (r: NetworkRestaurant) => [...new Set(r.zones.flatMap(z => z.areas.length ? z.areas : [z.name_ar]))].slice(0, 30).join(', ');

// the branch that serves this order, and what bringing it there takes
async function branchFor(r: NetworkRestaurant, p: { branch_id?: string; fulfilment?: Mode; area?: string }): Promise<{ code: string; delivery: (Delivery & { anywhere?: boolean }) | null }> {
  const named = p.branch_id ? r.branches.find(b => b.code === p.branch_id) : undefined;
  if (p.branch_id && !named) fail(`There is no branch "${p.branch_id}". The branches are: ${branchList(r)}.`);
  if (p.fulfilment !== 'pickup' && p.area) {
    const d = await deliveryTo(r, p.area);
    if (d.ok && d.branch_code) return { code: d.branch_code, delivery: d };
    if (d.ok) { const b = named || r.branches.find(x => x.delivery) || r.branches[0]; return { code: b.code, delivery: d }; }
    if (p.fulfilment === 'delivery') fail(`${both(r.name_ar, r.name_en)} does not deliver to "${p.area}". It delivers to: ${areaList(r)}.${r.pickup ? ' The customer can also collect the order from a branch.' : ''}`);
  }
  if (p.fulfilment && !named) {
    const able = r.branches.filter(b => b[p.fulfilment!]);
    if (!able.length) fail(p.fulfilment === 'pickup' ? 'This restaurant does not take pickup orders here. It delivers.' : 'This restaurant does not deliver. The customer can collect the order.');
    if (p.fulfilment === 'pickup' && able.length > 1) fail(`Ask which branch the customer will collect from, then pass its branch_id: ${branchList(r, 'pickup')}.`);
    return { code: able[0].code, delivery: null };
  }
  return { code: (named || r.branches.find(b => b.state === 'open') || r.branches[0] || fail('This restaurant has no open branches online.')).code, delivery: null };
}

const menuOr = async (slug: string, branch: string) => await networkMenu<QrMenuData & { code: string }>(slug, branch, 'assistants') || fail('This branch’s menu is not available right now.');
const groups = (i: QrItem) => i.levels.map(l => ({
  group: l.level, name: both(l.label_ar, l.label_en), required: l.required, min: l.min ?? (l.required ? 1 : 0), max: l.max,
  options: l.options.filter(o => !o.extra_charge).map(o => ({ name: both(o.name, o.name_en), extra_price: Number(o.price || 0) })) }));

export async function getMenu(p: { restaurant_id: string; branch_id?: string; area?: string; search?: string }) {
  const r = await restaurantOr(p.restaurant_id);
  const at = await branchFor(r, { branch_id: p.branch_id, area: p.area });
  const m = await menuOr(r.slug, at.code);
  const words = p.search ? [...new Set(p.search.split(/[\s،,]+/).filter(Boolean).flatMap(bothLanguages).map(norm))] : [];
  const all = m.categories.reduce((n, c) => n + c.items.length, 0);
  const brief = !words.length && all > 60;       // a long menu: the choices come with a search
  const sections = m.categories.map(c => ({
    name: both(c.name_ar, c.name_en) || 'Menu',
    dishes: c.items.filter(i => !words.length || words.some(x => norm(`${i.name} ${i.name_en || ''} ${i.desc || ''} ${c.name_ar || ''} ${c.name_en || ''}`).includes(x))).slice(0, 80).map(i => ({
      dish_id: i.code, name: both(i.name, i.name_en), description: brief ? null : i.desc?.slice(0, 200) || null, price: num(i.price),
      sold_by: i.unit === 'kg' ? 'kilogram' : 'portion', available: i.available && i.price != null, choices: brief ? null : groups(i) }))
  })).filter(s => s.dishes.length);
  return {
    restaurant_id: r.slug, restaurant: both(r.name_ar, r.name_en), branch_id: m.branch.code, branch: both(m.branch.name_ar, m.branch.name_en),
    open_now: m.branch.state === 'open', opening_hours: m.branch.hours_text_ar, currency: r.currency, vat_percent_added: num(m.branch.vat_percent),
    delivers_to_area: p.area ? !!at.delivery?.ok : null,
    offers: m.offers.map(o => both(o.title_ar, o.title_en)), sections, dishes_on_menu: all,
    note: brief ? 'This menu is long, so choices are left out. Call get_menu again with search to see a dish’s choices before pricing it.' : null
  };
}

// the choices as the menu writes them; either language is understood
function lines(m: QrMenuData, asked: AskedItem[]): CartRequestLine[] {
  const dishes = new Map(m.categories.flatMap(c => c.items).map(i => [i.code.toUpperCase(), i]));
  return asked.map(a => {
    const i = dishes.get(a.dish_id.trim().toUpperCase()) || fail(`There is no dish "${a.dish_id}" on this branch’s menu. Use the dish_id values from get_menu.`);
    const choices = (a.choices || []).filter(c => c.options.length).map(c => {
      const l = i.levels.find(x => x.level === c.group) || fail(`"${both(i.name, i.name_en)}" has no choice group ${c.group}. Its groups: ${JSON.stringify(groups(i))}`);
      return { level: l.level, selected: c.options.map(o => {
        const want = norm(o);
        const hit = l.options.find(x => [x.name, x.name_en || '', both(x.name, x.name_en)].some(n => n && norm(n) === want));
        return (hit || fail(`"${o}" is not an option of "${both(l.label_ar, l.label_en)}" for ${both(i.name, i.name_en)}. The options: ${l.options.map(x => both(x.name, x.name_en)).join(', ')}.`)).name;
      }) };
    });
    return { code: i.code, quantity: a.quantity, choices, ...(a.note ? { notes: a.note.slice(0, 200) } : {}) };
  });
}

const WHY: Record<string, string> = {
  SOLD_OUT: 'has sold out at this branch today', DINE_IN_ONLY: 'is only served inside the restaurant', NO_PRICE: 'has no online price; the branch prices it',
  QUANTITY: 'can’t be ordered in that quantity', CHOICE_MISSING: 'needs a choice the customer has not made', CHOICE_TOO_MANY: 'has more options picked than allowed',
  CHOICE_UNKNOWN: 'does not have that option', CHOICE_PRICED_AT_BRANCH: 'has an option only the branch can price', NOT_ON_MENU: 'is not on this branch’s menu' };
function explain(q: Quoted, m: QrMenuData): string {
  const [name] = (q.detail || '').split(':');
  const i = m.categories.flatMap(c => c.items).find(x => x.name === name.trim());
  const need = q.error?.startsWith('CHOICE') && i ? ` Ask the customer. The choices: ${JSON.stringify(groups(i))}` : '';
  return `${q.detail || 'The order'} ${WHY[q.error || ''] || 'could not be priced'}.${need}`;
}

export async function priceOrder(p: AskedOrder) {
  const r = await restaurantOr(p.restaurant_id);
  if (!p.items.length) fail('Add at least one dish.');
  const at = await branchFor(r, p);
  const m = await menuOr(r.slug, at.code);
  const cart = lines(m, p.items);
  const q = await quoteOnline(m.code, { items: cart, fulfilment: p.fulfilment, area: p.area });
  if (!q.ok || !q.priced) fail(explain(q, m));
  const c = q.priced!;
  const min = p.fulfilment === 'delivery' ? num(q.delivery?.min_order) : null;
  const names = new Map(m.categories.flatMap(x => x.items).map(i => [i.code, i]));
  const branch = r.branches.find(b => b.code === at.code)!;
  return {
    cart, r, m, branchCode: at.code, named: c.lines.map(l => names.get(l.code)?.name || l.item_name),
    out: {
      restaurant_id: r.slug, restaurant: both(r.name_ar, r.name_en), branch_id: at.code, branch: both(m.branch.name_ar, m.branch.name_en), open_now: m.branch.state === 'open',
      fulfilment: p.fulfilment, area: p.fulfilment === 'delivery' ? p.area || null : null,
      collect_from: p.fulfilment === 'pickup' ? both(branch.address_ar, branch.address_en) || null : null,
      time: p.fulfilment === 'delivery' ? minutes(at.delivery || {}) : `ready in about ${m.branch.prep_minutes || 20} minutes`,
      items: c.lines.map(l => ({
        quantity: Number(l.quantity), name: both(names.get(l.code)?.name || l.item_name, names.get(l.code)?.name_en), sold_by: l.unit === 'kg' ? 'kilogram' : 'portion',
        choices: l.choices.flatMap(x => x.selected.map(s => s.name)), price: Number(l.line_total), free: !!l.gift })),
      subtotal: c.subtotal, discount: c.discount_total, offers_applied: c.applied_offers.map(o => String(o.title || o.title_ar || '')).filter(Boolean), vat: num(c.vat),
      delivery_fee: p.fulfilment === 'delivery' ? num(q.fee) : null, total: q.total!, currency: r.currency,
      minimum_order: min, below_minimum_by: min != null && c.subtotal < min ? Math.round((min - c.subtotal) * 100) / 100 : null,
      pay_with: [r.pay.card && 'card or wallet online', r.pay.cash && `cash on ${p.fulfilment === 'delivery' ? 'delivery' : 'pickup'}`].filter(Boolean) as string[]
    }
  };
}

export interface OrderCard {
  lang: 'ar' | 'en' | null; color: string; on: string; url: string; currency: string; symbol: string; name: { ar: string; en: string }; branch: { ar: string; en: string };
  fulfilment: Mode; area: string | null; minutes: string | null;
  items: { quantity: number; kg: boolean; price: number; free: boolean; choices: string[]; name: string; name_en: string }[];
  subtotal: number; discount: number; vat: number | null; delivery_fee: number | null; total: number;
}

export async function startCheckout(p: AskedOrder & { language?: 'ar' | 'en' }, channel: string, site: string) {
  if (p.fulfilment === 'delivery' && !p.area?.trim()) fail('Ask the customer which area or neighbourhood to deliver to. Only the area: they type the full address on the checkout page.');
  const { cart, r, m, branchCode, out, named } = await priceOrder(p);
  if (out.below_minimum_by) fail(`The minimum for delivery there is ${out.minimum_order} ${out.currency} of food. This order needs ${out.below_minimum_by} ${out.currency} more, or the customer can collect it.`);
  if (!out.open_now) fail(m.branch.state === 'busy' ? 'This branch has paused online orders for a short while because it is busy. Try again later, or offer another restaurant.'
    : `This branch is closed now.${m.branch.hours_text_ar ? ` Its hours: ${m.branch.hours_text_ar}.` : ''} Offer to order when it opens, or another restaurant.`);
  const { data, error } = await adminClient().rpc('web_cart_create', { p: { slug: r.slug, branch: branchCode, channel, lines: cart, fulfilment: p.fulfilment, area: p.area?.trim() || null } });
  const c = data as { ok: boolean; token?: string; error?: string } | null;
  if (error || !c?.ok) fail(c?.error === 'TOO_MANY' ? 'This restaurant is receiving too many orders at once. Try again in a few minutes.' : 'The checkout could not be opened. Try again.');
  const url = `${site}/eat/c/${c!.token}${p.language === 'en' ? '?lang=en' : ''}`;
  const dishes = new Map(m.categories.flatMap(x => x.items).map(i => [i.name, i.name_en]));
  // what the card in the chat draws, in either language; the assistant itself reads `out`
  const card: OrderCard = {
    lang: p.language || null, color: signOf(r.color || '#0B222E'), on: onColor(signOf(r.color || '#0B222E')), url, currency: r.currency, symbol: r.currency_symbol,
    name: { ar: r.name_ar, en: r.name_en || r.name_ar }, branch: { ar: m.branch.name_ar, en: m.branch.name_en || m.branch.name_ar }, fulfilment: p.fulfilment, area: out.area,
    minutes: p.fulfilment === 'delivery' ? out.time?.replace(/ minutes$/, '') || null : String(m.branch.prep_minutes || 20),
    items: out.items.map((i, k) => ({ quantity: i.quantity, kg: i.sold_by === 'kilogram', price: i.price, free: i.free, choices: i.choices, name: named[k], name_en: dishes.get(named[k]) || named[k] })),
    subtotal: out.subtotal, discount: out.discount, vat: out.vat, delivery_fee: out.delivery_fee, total: out.total };
  return { out: { ...out, checkout_url: url, placed: false }, card };
}

const STATUS: Record<string, string> = {
  checkout_not_opened: 'Not ordered yet: the customer has not opened the checkout link.', checkout_opened: 'Not ordered yet: the customer opened the checkout but has not finished it.',
  waiting_for_payment: 'Waiting for the customer to finish paying by card.', waiting_for_confirmation: 'Waiting for the customer to confirm the order with one WhatsApp message.',
  expired: 'It was not completed in time, so nothing was ordered. Start a new checkout to order.', cancelled: 'The order was cancelled.', rejected: 'The restaurant could not take this order.',
  placed: 'The restaurant received the order.', accepted: 'The restaurant accepted the order.', preparing: 'The kitchen is preparing it.', ready: 'It is ready.',
  out_for_delivery: 'It is on its way.', delivered: 'It was delivered.', picked_up: 'It was collected.' };
export async function orderStatus(url: string) {
  const token = /\/eat\/c\/([0-9a-f]{16,64})/.exec(url)?.[1] || (/^[0-9a-f]{16,64}$/.test(url.trim()) ? url.trim() : '') || fail('Pass the checkout_url that start_checkout returned.');
  const { data } = await adminClient().rpc('web_cart_status', { p_token: token });
  const s = data as { ok: boolean; status: string; order_no: string | null; fulfilment: Mode | null; eta: string | null; total: number | null;
                      restaurant: { name_ar: string; name_en: string | null; currency: string } } | null;
  if (!s?.ok) return fail('No checkout with this link. It may be older than a week.');
  return { status: s.status, meaning: STATUS[s.status] || s.status, restaurant: both(s.restaurant.name_ar, s.restaurant.name_en), order_number: s.order_no,
           fulfilment: s.fulfilment, expected: s.eta, total: num(s.total), currency: s.restaurant.currency };
}
