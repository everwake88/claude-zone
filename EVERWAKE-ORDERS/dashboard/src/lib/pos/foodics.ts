import { byCard, call, cashierNote, linesOf, mode, orderTitle, PosError, r2, type Connection, type Pos, type PosOrder, type Sale } from './types';

// Foodics, through its marketplace app: the owner signs in to Foodics and
// allows Everwake (FOODICS_CLIENT_ID / FOODICS_CLIENT_SECRET, from Foodics).
// https://apidocs.foodics.com/core/

const sandbox = () => process.env.FOODICS_SANDBOX === '1';
export const foodicsConfigured = () => !!(process.env.FOODICS_CLIENT_ID && process.env.FOODICS_CLIENT_SECRET);
export const foodicsAuthorize = (state: string) => `https://console${sandbox() ? '-sandbox' : ''}.foodics.com/authorize?client_id=${encodeURIComponent(process.env.FOODICS_CLIENT_ID || '')}&state=${encodeURIComponent(state)}`;
const HOST = () => process.env.FOODICS_API_URL || `https://api${sandbox() ? '-sandbox' : ''}.foodics.com`;

export async function foodicsToken(code: string, redirect: string): Promise<string> {
  const r = await call(`${HOST()}/oauth/token`, { json: { grant_type: 'authorization_code', code, client_id: process.env.FOODICS_CLIENT_ID, client_secret: process.env.FOODICS_CLIENT_SECRET, redirect_uri: redirect } });
  if (!r.access_token) throw new PosError('Foodics did not give access. Connect again', 'فودكس مداش صلاحية، اربطوا تاني', '', true);
  return String(r.access_token);
}

const api = (c: Connection, path: string, init: { method?: string; json?: unknown } = {}) => call(`${HOST()}/v5${path}`, { ...init, headers: { authorization: `Bearer ${c.secret}` } });
async function all<T>(c: Connection, path: string): Promise<T[]> {
  const out: T[] = [];
  for (let page = 1; page <= 85; page++) {                       // 90 calls a minute is their limit
    const r = await api(c, `${path}${path.includes('?') ? '&' : '?'}page=${page}`);
    out.push(...((r.data as T[]) || []));
    const last = Number((r.meta as { last_page?: number } | undefined)?.last_page || 1);
    if (page >= last) break;
  }
  return out;
}
interface Product { id: string; name: string; name_localized: string | null; description?: string | null; description_localized?: string | null; barcode?: string | null; selling_method?: number; price: number | null; is_active: boolean; is_ready?: boolean; deleted_at?: string | null;
                    category?: { name: string; name_localized: string | null } | null; tax_group?: { id: string } | null; branches?: { id: string; pivot?: { is_active?: boolean; is_in_stock?: boolean } }[] }
const AR = /[\u0600-\u06FF]/;
interface Sold { quantity: number; status?: number; is_ingredients_wasted?: boolean | number; product?: { id: string } | null }
interface Bill { id: string; reference: string | null; status: number; created_at: string; closed_at: string | null; branch?: { id: string } | null; products?: Sold[]; combos?: { products?: Sold[] }[] }

export const foodics: Pos = {
  async check(c) {
    const [me, places, pays, charges, settings] = await Promise.all([api(c, '/whoami'), all<{ id: string; name: string; name_localized: string | null; type?: number; receives_online_orders?: boolean; deleted_at?: string | null }>(c, '/branches'),
      all<{ id: string; name: string; type: number; is_active: boolean }>(c, '/payment_methods'), all<{ id: string; name: string; is_open_charge: boolean }>(c, '/charges'), api(c, '/settings')]);
    const b = (me.data as { business?: { name: string; reference: number } } | undefined)?.business || (me as { business?: { name: string; reference: number } }).business;
    return { name: b?.name || 'Foodics', config: { reference: b?.reference ?? null, tax_included: !!(settings.data as { tax_inclusive_pricing?: boolean } | undefined)?.tax_inclusive_pricing },
             lists: { places: places.filter(p => !p.deleted_at && p.receives_online_orders !== false).map(p => ({ id: p.id, name: p.name_localized || p.name })), payments: pays.filter(p => p.is_active).map(p => ({ id: p.id, name: p.name, cash: p.type === 1 })),
                      charges: charges.filter(x => x.is_open_charge).map(x => ({ id: x.id, name: x.name })) } };
  },
  async catalog(c) {
    const [list, groups] = await Promise.all([all<Product>(c, '/products?include=category,tax_group'), all<{ id: string; taxes?: { id: string; rate: number }[] }>(c, '/tax_groups?include=taxes')]);
    const tax = new Map(groups.map(g => [g.id, (g.taxes || []).map(t => ({ id: t.id, rate: Number(t.rate) }))]));
    return list.filter(p => !p.deleted_at).map(p => {
      const [ar, en] = AR.test(p.name) ? [p.name, p.name_localized] : [p.name_localized || p.name, p.name];
      const taxes = tax.get(p.tax_group?.id || '') || [];
      return { id: p.id, name: ar, name_en: en && en !== ar ? en : null, price: p.price == null ? null : Number(p.price), available: p.is_active, category: p.category?.name_localized || p.category?.name || null,
               description: p.description_localized || p.description || null, taxes, adds_tax: !c.config.tax_included && taxes.some(t => t.rate > 0), tax_added: c.config.tax_included ? 0 : taxes.reduce((n, t) => n + t.rate, 0),
               barcode: p.barcode || null, unit: p.selling_method === 2 ? 'kg' as const : 'piece' as const };
    });
  },
  async send(c, o, items, again) {
    const branch = c.branches[o.branch_id].id;
    if (again) {
      const recent = (await api(c, `/orders?filter[branch_id]=${branch}&filter[source]=2&sort=-created_at`)).data as { id: string; reference?: string; number?: number; meta?: Record<string, unknown> | null }[] | undefined;
      const got = recent?.find(x => x.meta?.everwake_order === o.order_no);
      if (got) return { ref: got.id, no: String(got.number ?? got.reference ?? '') };
    }
    const lines = linesOf(c, o, items, false);
    const cat = new Map(c.catalog.map(x => [x.id, x]));
    const products = lines.map(l => {
      const net = l.total * (o.subtotal > 0 ? 1 - (o.discount_total || 0) / o.subtotal : 1);
      return { product_id: l.pos_id, quantity: l.qty, unit_price: r2(l.unit), total_price: r2(l.total), ...(l.note ? { kitchen_notes: l.note } : {}),
               taxes: (cat.get(l.pos_id)?.taxes || []).map(t => ({ id: t.id, rate: t.rate, amount: r2(c.config.tax_included ? net - net / (1 + t.rate / 100) : net * t.rate / 100) })) };
    });
    const customer = await buyer(c, o);
    const fee = o.delivery_fee && mode(o) === 'delivery' && c.options.charge_id ? o.delivery_fee : 0;
    const total = r2(o.total - (fee ? 0 : o.delivery_fee || 0));
    const pay = byCard(o) ? c.options.pay_card : null;           // cash is taken, and entered, at the till
    const r = await api(c, '/orders', { json: {
      type: mode(o) === 'table' ? 1 : mode(o) === 'delivery' ? 3 : 2, branch_id: branch, guests: 1, ...customer, customer_notes: cashierNote(c, o), kitchen_notes: [orderTitle(o), o.table ? `ترابيزة ${o.table}` : '', o.notes].filter(Boolean).join(' · '),
      meta: { everwake_order: o.order_no, '3rd_party_order_number': o.order_no, source: 'Everwake' }, products,
      ...(o.discount_total ? { discount_type: 1, discount_amount: r2(o.discount_total) } : {}), ...(fee ? { charges: [{ charge_id: c.options.charge_id, amount: r2(fee), tax_exclusive_amount: r2(fee) }] } : {}),
      subtotal_price: r2(lines.reduce((n, l) => n + l.total, 0)), total_price: total, ...(pay ? { payments: [{ payment_method_id: pay, amount: total, tendered: total }] } : {}) } });
    const d = r.data as { id?: string; reference?: string; number?: number } | undefined;
    if (!d?.id) throw new PosError('Foodics did not save the order', 'فودكس مسجلش الطلب');
    return { ref: d.id, no: String(d.number ?? d.reference ?? '') };
  },
  async cancel(c, ref) {
    const d = (await api(c, `/orders/${ref}`)).data as { status: number } | undefined;
    if (!d || [3, 7].includes(d.status)) return;
    if (d.status !== 1) throw new PosError('The cashier already took this order in Foodics. Void it there', 'الكاشير استلم الطلب في فودكس، الغوه من هناك', '', true);
    await api(c, `/orders/${ref}`, { method: 'PUT', json: { status: 3 } });
  },
  async stock(c) {
    const list = await all<Product>(c, '/products?include=branches');
    return list.flatMap(p => Object.entries(c.branches).map(([place, b]) => {
      const at = p.branches?.find(x => x.id === b.id)?.pivot;
      return { pos_id: p.id, place, available: p.is_active && !p.deleted_at && at?.is_active !== false && at?.is_in_stock !== false };
    }));
  },
  // Bills in the order of their numbers. A number is given when the bill opens, so the place we keep stops before the
  // oldest one still open (for a day and a half at most); what is read again after it is recognised by its id.
  async sales(c): Promise<{ sales: Sale[]; config: Connection['config'] }> {
    const now = new Date(), utc = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' '), open = (o: Bill) => [1, 2, 8].includes(o.status) && o.created_at > utc(new Date(now.getTime() - 36 * 3600e3));
    if (!c.config.sales_from) {                                  // the first look: from here on
      const last = ((await api(c, '/orders?sort=-created_at')).data as Bill[] || []).filter(o => Number(o.reference) > 0), waiting = last.filter(open);
      return { sales: [], config: { sales_from: utc(now), sales_after: waiting.length ? Math.min(...waiting.map(o => Number(o.reference))) - 1 : Math.max(0, ...last.map(o => Number(o.reference))) } };
    }
    const ours = new Map(Object.entries(c.branches).map(([branch, there]) => [there.id, branch])), sales: Sale[] = [];
    let at = Number(c.config.sales_after || 0), keep = at, held = false;
    for (let n = 0; n < 40; n++) {
      const page = (await api(c, `/orders?sort=reference&filter[reference_after]=${at}&include=branch,products.product,combos.products.product`)).data as Bill[] || [];
      const before = at;
      for (const o of page) {
        at = Math.max(at, Number(o.reference) || 0);
        held ||= open(o);
        if (!held) keep = at;
        const branch_id = ours.get(o.branch?.id || '');
        if (!branch_id || (o.status !== 4 && o.status !== 5) || (o.closed_at || o.created_at) < String(c.config.sales_from)) continue;
        // 5 = a return: back on the shelf, except what was thrown away. Lines moved to another bill, voided or declined don't count
        const lines = [...(o.products || []), ...(o.combos || []).flatMap(x => x.products || [])]
          .filter(l => l.product?.id && l.quantity && ![4, 5, 7].includes(l.status || 0) && !(o.status === 5 && l.is_ingredients_wasted))
          .map(l => ({ pos_id: l.product!.id, quantity: o.status === 5 ? -Math.abs(l.quantity) : l.quantity }));
        if (lines.length) sales.push({ ref: o.id, branch_id, lines });
      }
      if (at === before) break;
    }
    return { sales, config: { sales_after: keep } };
  },
  async statuses(c, refs) {
    const out: { ref: string; status: string }[] = [];
    for (const r of refs.slice(0, 40)) {                         // 90 calls a minute is their limit
      const d = (await api(c, `/orders/${r.ref}`)).data as { status: number; delivery_status: number | null; kitchen_received_at?: string | null; kitchen_done_at?: string | null } | undefined;
      const s = !d ? null : d.status === 3 ? 'rejected' : d.status === 7 ? 'cancelled'
        : r.delivery && d.delivery_status ? [null, 'preparing', 'ready', 'ready', 'out_for_delivery', 'delivered', 'delivered'][d.delivery_status]
        : d.status === 4 && !r.delivery && !r.paid ? 'done' : d.kitchen_done_at ? 'ready' : d.kitchen_received_at ? 'preparing' : d.status === 2 || d.status === 4 ? 'accepted' : null;
      if (s) out.push({ ref: r.ref, status: s });
    }
    return out;
  }
};

// Foodics wants a customer on the order, and their address on a delivery
async function buyer(c: Connection, o: PosOrder): Promise<{ customer_id?: string; customer_address_id?: string }> {
  const phone = (o.customer?.phone || '').replace(/\D/g, '');
  if (!phone) return {};
  const egypt = /^(?:20)?0?(1\d{9})$/.exec(phone);
  const [dial, local] = egypt ? [20, egypt[1]] : [Number(phone.slice(0, 3)), phone.slice(3)];
  const found = (await api(c, `/customers?filter[phone]=${local}`)).data as { id: string; phone: string }[] | undefined;
  const id = found?.find(x => x.phone === local)?.id || ((await api(c, '/customers', { json: { name: o.customer?.full_name || phone, dial_code: dial, phone: local } })).data as { id?: string } | undefined)?.id;
  if (!id || mode(o) !== 'delivery' || !o.address) return id ? { customer_id: id } : {};
  const mine = (await api(c, `/addresses?filter[customer_id]=${id}`)).data as { id: string; description: string }[] | undefined;
  const address = mine?.find(a => a.description === o.address)?.id || ((await api(c, '/addresses', { json: { name: o.order_no, description: o.address, customer_id: id,
    ...(o.location?.lat ? { latitude: String(o.location.lat), longitude: String(o.location.lng) } : {}) } })).data as { id?: string } | undefined)?.id;
  return { customer_id: id, ...(address ? { customer_address_id: address } : {}) };
}
