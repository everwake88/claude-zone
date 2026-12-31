import { byCard, call, cashierNote, linesOf, mode, orderTitle, PosError, r2, type Connection, type Pos } from './types';

// Loyverse, with an access token from its Back Office. It has no open orders
// from outside, only finished sales, so an order goes there when it is handed
// over (settings can send it earlier). https://developer.loyverse.com/docs/

const api = (c: Connection, path: string, json?: unknown) => call(`${process.env.LOYVERSE_API_URL || 'https://api.loyverse.com/v1.0'}${path}`, { json, headers: { authorization: `Bearer ${c.secret}` } });
async function all<T>(c: Connection, path: string, key: string): Promise<T[]> {
  const out: T[] = [];
  for (let cursor = '', n = 0; n < 200; n++) {
    const r = await api(c, `${path}${path.includes('?') ? '&' : '?'}limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...((r[key] as T[]) || []));
    if (!(cursor = String(r.cursor || ''))) break;
  }
  return out;
}
interface Item { id: string; item_name: string; description?: string; category_id?: string; track_stock?: boolean; sold_by_weight?: boolean; tax_ids?: string[];
                 variants: { variant_id: string; option1_value?: string; option2_value?: string; option3_value?: string; barcode?: string | null; default_price?: number | null; stores?: { store_id: string; available_for_sale?: boolean }[] }[] }
const items = (c: Connection) => all<Item>(c, '/items', 'items');

export const loyverse: Pos = {
  async check(c) {
    const [me, stores, pays] = await Promise.all([api(c, '/merchant/'), api(c, '/stores'), api(c, '/payment_types')]);
    return { name: String(me.business_name || 'Loyverse'), lists: {
      places: (stores.stores as { id: string; name: string }[]).map(s => ({ id: s.id, name: s.name })),
      payments: (pays.payment_types as { id: string; name: string; type: string }[]).map(p => ({ id: p.id, name: p.name, cash: p.type === 'CASH' })) } };
  },
  async catalog(c) {
    const [list, cats, taxes] = await Promise.all([items(c), all<{ id: string; name: string }>(c, '/categories', 'categories'), all<{ id: string; type: string; rate: number }>(c, '/taxes', 'taxes')]);
    const cat = new Map(cats.map(x => [x.id, x.name])), adds = new Map(taxes.filter(t => t.type === 'ADDED' && t.rate > 0).map(t => [t.id, Number(t.rate)]));
    return list.flatMap(i => i.variants.map(v => {
      const added = (i.tax_ids || []).reduce((n, t) => n + (adds.get(t) || 0), 0);
      return {
      id: v.variant_id, name: [i.item_name, [v.option1_value, v.option2_value, v.option3_value].filter(Boolean).join(' / ')].filter(Boolean).join(' '),
      price: v.default_price ?? null, available: true, category: cat.get(i.category_id || '') || null, description: i.description?.replace(/<[^>]+>/g, ' ').trim() || null, adds_tax: added > 0, tax_added: added,
      barcode: v.barcode || null, unit: i.sold_by_weight ? 'kg' as const : 'piece' as const }; }));
  },
  async send(c, o, map, again) {
    // the last try may have got through before the line dropped
    if (again) {
      const r = (await api(c, `/receipts?order=${encodeURIComponent(o.order_no)}&limit=5`)).receipts as { receipt_number: string; order: string }[] | undefined;
      const got = r?.find(x => x.order === o.order_no);
      if (got) return { ref: got.receipt_number, no: got.receipt_number };
    }
    // discounts there must exist beforehand, so ours is taken off each line's price
    const lines = linesOf(c, o, map, true).map(l => ({ variant_id: l.pos_id, quantity: l.qty, price: r2(l.unit), ...(l.note ? { line_note: l.note.slice(0, 255) } : {}) }));
    if (o.delivery_fee && c.options.charge_id && mode(o) === 'delivery') lines.push({ variant_id: c.options.charge_id, quantity: 1, price: r2(o.delivery_fee) });
    const pay = byCard(o) ? c.options.pay_card : c.options.pay_cash;
    const r = await api(c, '/receipts', {
      store_id: c.branches[o.branch_id].id, order: o.order_no, source: `Everwake ${orderTitle(o).slice(o.order_no.length).trim()}`.trim(), note: cashierNote(c, o).slice(0, 500), receipt_date: new Date().toISOString(),
      line_items: lines, ...(pay ? { payments: [{ payment_type_id: pay, paid_at: new Date().toISOString() }] } : {}) });
    if (!r.receipt_number) throw new PosError('Loyverse did not save the order', 'Loyverse مسجلش الطلب');
    return { ref: String(r.receipt_number), no: String(r.receipt_number) };
  },
  async cancel(_c, ref) {
    throw new PosError('Refund this receipt in Loyverse: it does not take cancellations from outside', 'اعملوا مرتجع للإيصال من Loyverse', ref, true);
  },
  async stock(c) {
    const [list, levels] = await Promise.all([items(c), all<{ variant_id: string; store_id: string; in_stock: number }>(c, '/inventory', 'inventory_levels')]);
    const left = new Map(levels.map(l => [`${l.variant_id}:${l.store_id}`, l.in_stock]));
    const ours = Object.entries(c.branches);
    return list.flatMap(i => i.variants.flatMap(v => ours.map(([place, b]) => {
      const at = v.stores?.find(s => s.store_id === b.id);
      const off = at?.available_for_sale === false, n = i.track_stock ? left.get(`${v.variant_id}:${b.id}`) ?? null : null;
      return { pos_id: v.variant_id, place, quantity: n, off, available: !off && !(n != null && n <= 0) };
    })));
  },
  async statuses() { return []; }       // a receipt is already finished
};
