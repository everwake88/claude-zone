import { createHash } from 'node:crypto';
import { checkHost } from '../public-url';
import { byCard, call, cashierNote, keyRefused, linesOf, mode, orderTitle, PosError, r2, type Connection, type Pos, type StockRow } from './types';

// Odoo 18 and newer, through its own external API (JSON-RPC): on Odoo's Custom
// plan, Odoo.sh or your own server. The order lands on the till as an open
// order the cashier sees at once; a paid one carries its online payment.
// https://www.odoo.com/documentation/18.0/developer/reference/external_api.html

type Row = Record<string, unknown> & { id: number };
const DOWN = () => new PosError('The till is closed in Odoo. Open its session, then it goes through', 'الكاشير مقفول في أودو، افتحوا الـ session');

async function rpc(c: Connection, service: string, method: string, args: unknown[]): Promise<unknown> {
  const url = String(c.config.url || '');
  if (process.env.POS_ALLOW_LOCAL !== '1') {
    if (!url.startsWith('https://')) throw new PosError('Odoo’s address must start with https://', 'عنوان أودو لازم يبدأ بـ https', '', true);
    await checkHost(url).catch(() => { throw new PosError('This address can’t be reached from the internet', 'عنوان أودو مش متاح من الإنترنت', '', true); });
  }
  const res = await call(`${url}/jsonrpc`, { json: { jsonrpc: '2.0', method: 'call', id: 1, params: { service, method, args } } });
  const err = res.error as { message?: string; data?: { name?: string; message?: string } } | undefined;
  if (err) {
    const why = err.data?.message || err.message || '';
    if (/AccessDenied/.test(err.data?.name || '')) throw keyRefused();
    if (/AccessError/.test(err.data?.name || '')) throw new PosError('This Odoo user may not do that. Give it the Point of Sale administrator role', 'مستخدم أودو محتاج صلاحية مدير نقاط البيع', '', true);
    if (/does not exist|OperationalError/.test(why)) throw new PosError('There is no Odoo database with this name', 'اسم قاعدة بيانات أودو غلط', '', true);
    throw new PosError('Odoo refused', 'أودو رفض', why.split('\n')[0].slice(0, 200), /ValidationError|UserError|ValueError|MissingError/.test(err.data?.name || ''));
  }
  return res.result;
}
const run = <T = Row[]>(c: Connection, model: string, method: string, args: unknown[], kw: Record<string, unknown> = {}) =>
  rpc(c, 'object', 'execute_kw', [c.config.db, c.config.uid, c.secret, model, method, args, kw]) as Promise<T>;
const read = (c: Connection, model: string, domain: unknown[], fields: string[], more: Record<string, unknown> = {}) => run(c, model, 'search_read', [domain], { fields, ...more });

const added = (taxes: Row[]) => {
  const on = taxes.filter(t => Number(t.amount) > 0 && !t.price_include);
  return { adds_tax: on.length > 0, tax_added: on.every(t => t.amount_type === 'percent') ? on.reduce((n, t) => n + Number(t.amount), 0) : 0 };
};

// How many are left where each branch's till takes its goods from. An open bill has not touched Odoo's stock yet, and a
// company may have it move only when the till closes: both are taken off here. (Our own orders there are open bills too.)
async function shelves(c: Connection, ids: number[]): Promise<StockRow[]> {
  const all = { context: { active_test: false } };
  const tills = await read(c, 'pos.config', [], ['picking_type_id'], all);
  const kinds = await read(c, 'stock.picking.type', [['id', 'in', tills.map(t => (t.picking_type_id as [number, string] | false) || [0]).map(x => x[0])]], ['default_location_src_id'], all);
  const from = new Map(kinds.map(k => [k.id, (k.default_location_src_id as [number, string] | false) || null]));
  const place = new Map(tills.map(t => [t.id, from.get((t.picking_type_id as [number, string] | false) ? (t.picking_type_id as [number, string])[0] : 0)?.[0]]));
  const out: StockRow[] = [];
  for (const where of new Set(Object.values(c.branches).map(b => place.get(Number(b.id))))) {
    if (!where) continue;
    const branches = Object.entries(c.branches).filter(([, b]) => place.get(Number(b.id)) === where).map(([k]) => k);
    const waiting = new Map<number, number>();
    const lines = await read(c, 'pos.order.line', [['order_id.session_id.state', '!=', 'closed'], ['order_id.config_id', 'in', [...place].filter(([, l]) => l === where).map(([t]) => t)],
      ['order_id.state', 'in', ['draft', 'paid', 'done', 'invoiced']], ['order_id.picking_ids', '=', false]], ['product_id', 'qty']);
    for (const l of lines) { const p = (l.product_id as [number, string])[0]; waiting.set(p, (waiting.get(p) || 0) + Number(l.qty)); }
    for (let i = 0; i < ids.length; i += 2000) {
      const rows = await read(c, 'product.product', [['id', 'in', ids.slice(i, i + 2000)]], ['available_in_pos', 'sale_ok', 'active', 'is_storable', 'qty_available'], { context: { active_test: false, location: where } });
      for (const p of rows) {
        const off = !p.active || !p.available_in_pos || !p.sale_ok, quantity = p.is_storable ? Math.round((Number(p.qty_available) - (waiting.get(p.id) || 0)) * 1000) / 1000 : null;
        for (const b of branches) out.push({ pos_id: String(p.id), place: b, quantity, off, available: !off });
      }
    }
  }
  return out;
}

export const odoo: Pos = {
  async check(c) {
    const version = await rpc(c, 'common', 'version', []).catch(e => { if (e instanceof PosError && e.final && !/refused/.test(e.message)) throw e; return null; }) as { server_version_info?: (number | string)[] } | null;
    const major = Number(String(version?.server_version_info?.[0] || '').replace(/\D/g, ''));
    if (!major) throw new PosError('No Odoo answered at this address. Check it: it’s the one you open Odoo with', 'العنوان ده مش أودو', '', true);
    if (major < 18) throw new PosError('Odoo 18 or newer is needed. Yours is', 'محتاج أودو 18 أو أحدث', String(major), true);
    if (!c.config.db) {
      // Odoo Online names the database after the address
      const host = new URL(String(c.config.url)).hostname;
      const all = await rpc(c, 'db', 'list', []).catch(() => null) as string[] | null;
      c.config.db = all?.length === 1 ? all[0] : host.endsWith('.odoo.com') ? host.split('.')[0] : null;
      if (!c.config.db) throw new PosError('Write the database name too: it is at the top of Odoo’s Settings page', 'اكتبوا اسم قاعدة البيانات', '', true);
    }
    const uid = await rpc(c, 'common', 'authenticate', [c.config.db, c.config.login, c.secret, {}]);
    if (!uid) throw keyRefused();
    c.config.uid = uid as number;
    const [me, tills, pays] = await Promise.all([
      read(c, 'res.users', [['id', '=', uid]], ['company_id']),
      read(c, 'pos.config', [], ['name']),
      read(c, 'pos.payment.method', [], ['name', 'is_cash_count', 'config_ids', 'type'])]);
    const till = new Map(tills.map(t => [t.id, String(t.name)]));
    return {
      name: (me[0]?.company_id as [number, string])?.[1] || 'Odoo', config: { db: c.config.db, uid: uid as number, version: major },
      lists: { places: tills.map(t => ({ id: String(t.id), name: String(t.name) })),
               // several tills each have their own "Cash": say whose
               payments: pays.filter(p => p.type !== 'pay_later' && (p.config_ids as number[]).length).map(p => ({ id: String(p.id), cash: !!p.is_cash_count,
                 name: pays.filter(x => x.name === p.name).length > 1 ? `${p.name} (${(p.config_ids as number[]).map(i => till.get(i)).filter(Boolean).join(', ')})` : String(p.name) })) }
    };
  },

  async catalog(c) {
    const [rows, ar] = await Promise.all(['en_US', 'ar_001'].map(async lang => {
      const out: Row[] = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const page = await read(c, 'product.product', [['available_in_pos', '=', true], ['sale_ok', '=', true]],
          ['display_name', 'lst_price', 'pos_categ_ids', 'taxes_id', 'description_sale', 'barcode', 'to_weight'], { offset, limit: 1000, order: 'id', context: { lang, display_default_code: false } }).catch(e => { if (lang === 'en_US') throw e; return []; });
        out.push(...page);
        if (page.length < 1000) break;
      }
      return out;
    }));
    const [cats, taxes] = await Promise.all([read(c, 'pos.category', [], ['name']), read(c, 'account.tax', [['type_tax_use', '=', 'sale']], ['price_include', 'amount', 'amount_type'])]);
    const cat = new Map(cats.map(x => [x.id, String(x.name)])), tax = new Map(taxes.map(x => [x.id, x])), arabic = new Map(ar.map(x => [x.id, String(x.display_name)]));
    return rows.map(p => {
      const en = String(p.display_name), name = arabic.get(p.id) || en, mine = (p.taxes_id as number[]).map(t => tax.get(t)).filter((t): t is Row => !!t);
      return { id: String(p.id), name, name_en: en === name ? null : en, price: Number(p.lst_price), available: true, category: cat.get((p.pos_categ_ids as number[])[0]) || null,
               description: (p.description_sale as string) || null, ...added(mine), barcode: (p.barcode as string) || null, unit: p.to_weight ? 'kg' as const : 'piece' as const,
               taxes: (p.taxes_id as number[]).map(id => ({ id: String(id), rate: Number(tax.get(id)?.amount || 0) })) };
    });
  },

  async send(c, o, items) {
    // the order's own id there, always the same: a try whose answer got lost is found, not repeated
    const uuid = (part: string) => createHash('sha256').update(`${c.id}:${o.id}:${part}`).digest('hex').replace(/^(.{8})(.{4}).(.{3}).(.{3})(.{12}).*$/, '$1-$2-4$3-8$4-$5');
    const [there] = await read(c, 'pos.order', [['uuid', '=', uuid('order')]], ['id'], { limit: 1 });
    if (there) return { ref: String(there.id), no: orderTitle(o) };
    const lines = linesOf(c, o, items, false);
    const till = Number(c.branches[o.branch_id].id);
    const [session] = await read(c, 'pos.session', [['config_id', '=', till], ['state', 'in', ['opened', 'opening_control']], ['rescue', '=', false]], ['id'], { limit: 1 });
    if (!session) throw DOWN();
    const off = o.subtotal > 0 ? (o.discount_total || 0) / o.subtotal * 100 : 0;
    if (o.delivery_fee && c.options.charge_id && mode(o) === 'delivery')
      lines.push({ pos_id: c.options.charge_id, name: 'delivery', qty: 1, unit: o.delivery_fee, total: o.delivery_fee, note: '', gift: false });
    const cat = new Map(c.catalog.map(x => [x.id, x]));
    let total = 0, tax = 0;
    const rows = await Promise.all(lines.map(async (l, i) => {
      const ids = (cat.get(l.pos_id)?.taxes || []).map(t => Number(t.id)), discount = l.gift || l.name === 'delivery' ? 0 : off;
      const price = l.unit * (1 - discount / 100);
      const t = ids.length ? await run<{ total_excluded: number; total_included: number }>(c, 'account.tax', 'compute_all', [ids, price], { quantity: l.qty }) : { total_excluded: price * l.qty, total_included: price * l.qty };
      total += t.total_included; tax += t.total_included - t.total_excluded;
      return [0, 0, { uuid: uuid(`line${i}`), product_id: Number(l.pos_id), full_product_name: cat.get(l.pos_id)?.name || l.name, qty: l.qty, price_unit: l.unit, discount, tax_ids: [[6, 0, ids]], price_type: 'manual',
                      price_subtotal: r2(t.total_excluded), price_subtotal_incl: r2(t.total_included), ...(l.note ? { customer_note: l.note } : {}) }];
    }));
    total = r2(total);
    const method = byCard(o) ? c.options.pay_card : null;       // cash: the cashier takes it, as with any open order
    const has = await run<Record<string, unknown>>(c, 'pos.order', 'fields_get', [['general_note', 'general_customer_note', 'takeaway', 'preset_id']], { attributes: ['type'] });
    const note = cashierNote(c, o);
    // Odoo 19 labels an order dine in, takeout or delivery: use the till's own labels when it has them
    let preset: number | null = null;
    if ('preset_id' in has) {
      const [t] = await read(c, 'pos.config', [['id', '=', till]], ['use_presets', 'available_preset_ids', 'default_preset_id']);
      const want = { table: /dine|eat.?in|table|صاله|صالة|داخل/i, pickup: /take|pick|collect|تيك|استلام|سفري/i, delivery: /deliver|توصيل|دليفري/i }[mode(o)];
      const own = t?.use_presets ? await read(c, 'pos.preset', [['id', 'in', [...(t.available_preset_ids as number[]), ...(t.default_preset_id ? [(t.default_preset_id as [number, string])[0]] : [])]]], ['name']) : [];
      preset = own.find(x => want.test(String(x.name)))?.id || null;
    }
    const seq = String(o.id % 10000).padStart(4, '0');
    const [saved] = await run<number[] | Record<string, Row[]>>(c, 'pos.order', 'sync_from_ui', [[{
      uuid: uuid('order'), state: 'draft', session_id: session.id, user_id: c.config.uid, partner_id: false, lines: rows, to_invoice: false,
      pos_reference: `${String(session.id).padStart(5, '0')}-990-${seq}`, name: `Order ${String(session.id).padStart(5, '0')}-990-${seq}`, sequence_number: Number(seq) || 1, tracking_number: orderTitle(o),
      floating_order_name: orderTitle(o), ...('general_customer_note' in has ? { general_customer_note: note } : 'general_note' in has ? { general_note: note } : {}), ...('takeaway' in has && !o.table ? { takeaway: true } : {}), ...(preset ? { preset_id: preset } : {}),
      amount_total: total, amount_tax: r2(tax), amount_paid: method ? total : 0, amount_return: 0,
      payment_ids: method ? [[0, 0, { uuid: uuid('pay'), name: o.order_no, payment_method_id: Number(method), amount: total }]] : []
    }]]).then(r => Array.isArray(r) ? r.map(id => ({ id })) as Row[] : (r['pos.order'] || []));
    if (!saved) throw new PosError('Odoo did not save the order', 'أودو مسجلش الطلب');
    return { ref: String(saved.id), no: orderTitle(o) };
  },

  async cancel(c, ref) {
    const [o] = await read(c, 'pos.order', [['id', '=', Number(ref)]], ['state']);
    if (!o || o.state === 'cancel') return;
    if (o.state !== 'draft') throw new PosError('The cashier already closed this order in Odoo. Refund it there', 'الكاشير قفل الطلب في أودو، اعملوا له مرتجع من هناك', '', true);
    await run(c, 'pos.order', 'write', [[o.id], { state: 'cancel' }]);
  },

  // Odoo keeps selling at zero stock; the switch in the settings is for those who count it.
  // A supermarket always gets the numbers, each branch from the shelf its till sells from.
  async stock(c) {
    const has = await run<Record<string, unknown>>(c, 'product.product', 'fields_get', [['is_storable', 'qty_available']], { attributes: ['type'] });
    const counted = 'is_storable' in has && 'qty_available' in has;
    const ids = c.catalog.map(x => Number(x.id));
    if (c.shop && counted) return shelves(c, ids);
    const rows = ids.length ? await read(c, 'product.product', [['id', 'in', ids]], ['available_in_pos', 'sale_ok', ...(counted ? ['is_storable', 'qty_available'] : [])], { context: { active_test: false } }) : [];
    return rows.map(p => ({ pos_id: String(p.id), place: null, available: !!p.available_in_pos && !!p.sale_ok && !(counted && p.is_storable && Number(p.qty_available) <= 0) }));
  },

  async statuses(c, refs) {
    const rows = await read(c, 'pos.order', [['id', 'in', refs.map(r => Number(r.ref))]], ['state']);
    const how = new Map(refs.map(r => [r.ref, r]));
    return rows.flatMap(o => {
      const r = how.get(String(o.id))!;
      if (o.state === 'cancel') return [{ ref: r.ref, status: 'cancelled' }];
      // paid at the till: a pickup in cash has been handed over; anything else is only accepted
      return o.state === 'draft' ? [] : [{ ref: r.ref, status: !r.paid && !r.delivery ? 'done' : 'accepted' }];
    });
  }
};
