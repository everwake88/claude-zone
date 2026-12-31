// What every cashier system (POS) must be able to do for us, and how an order
// of ours looks to one. The database side is migration 020: pos_*.

export type Provider = 'foodics' | 'odoo' | 'loyverse';
export interface Named { id: string; name: string }
// name = what the cashier sees there; adds_tax: it adds the tax to the price itself, tax_added: how many percent
export interface CatalogItem extends Named { name_en?: string | null; price: number | null; available: boolean; category?: string | null; description?: string | null; adds_tax?: boolean; tax_added?: number; taxes?: { id: string; rate: number }[];
                                             barcode?: string | null; unit?: 'kg' | 'piece' }
export interface Lists { places?: Named[]; payments?: (Named & { cash?: boolean })[]; charges?: Named[] }
export interface Options { send_orders?: boolean; send_when?: 'placed' | 'completed'; stock?: boolean; status?: boolean; prices?: boolean; pay_cash?: string; pay_card?: string; charge_id?: string }
export interface Connection {
  id: string; tenant_id: string; provider: Provider; status: string; secret: string | null; hook_token: string;
  config: Record<string, string | number | boolean | null>; branches: Record<string, Named>; options: Options; lists: Lists; catalog: CatalogItem[];
  shop?: boolean;               // a supermarket: it wants the quantities, not only what ran out
}
export interface PosOrder {
  id: number; order_no: string; source: string; branch_id: string; delivery_method: string | null; table: string | null; address: string | null; location: { lat?: number; lng?: number; maps_url?: string } | null;
  customer: { full_name?: string; phone?: string } | null; payment_method: string | null; payment_status: string; subtotal: number; discount_total: number; vat: number | null;
  delivery_fee: number | null; total: number; notes: string | null; placed_at: string;
  items: { code: string; name: string; quantity: number; unit: string; unit_price: number | null; line_total: number | null; choices: { selected?: { name: string }[] }[] | null; notes: string | null; gift: boolean }[];
}
// quantity: how many are left there (null = not counted there); off: not for sale there, however many are left
export interface StockRow { pos_id: string; place: string | null; available: boolean; quantity?: number | null; off?: boolean }
// a finished sale there, on one of our branches; a return is a minus
export interface Sale { ref: string; branch_id: string; lines: { pos_id: string; quantity: number }[] }
export interface OpenRef { ref: string; delivery: boolean; paid: boolean }
export interface Pos {
  // sign in with what the owner typed: the account's name, what to choose from, and settings worth keeping
  check(c: Connection): Promise<{ name: string; config?: Connection['config']; lists: Lists }>;
  catalog(c: Connection): Promise<CatalogItem[]>;
  send(c: Connection, o: PosOrder, items: Record<string, string>, again: boolean): Promise<{ ref: string; no?: string }>;
  cancel(c: Connection, ref: string, reason: string | null): Promise<void>;
  stock(c: Connection): Promise<StockRow[]>;
  // for a system that says what it sold and not what is left: the sales since the last look, and where that look ended
  sales?(c: Connection): Promise<{ sales: Sale[]; config: Connection['config'] }>;
  // where each order is now, in our words; 'done' = handed over
  statuses(c: Connection, refs: OpenRef[]): Promise<{ ref: string; status: string }[]>;
}

// en is shown (translated) on the dashboard; ar goes to the branch's WhatsApp
// when an order can't get through. final: trying again won't help.
export class PosError extends Error {
  constructor(en: string, public ar: string, public detail = '', public final = false) { super(detail ? `${en}: ${detail}` : en); }
}
export const keyRefused = () => new PosError('The key was refused. Connect again with a new one', 'السيستم رفض المفتاح، اربطوه من جديد', '', true);
export const refused = (detail: string) => new PosError('It refused the order', 'السيستم رفض الطلب', detail.slice(0, 200), true);
export const unmatched = (names: string[]) => new PosError('These dishes are not matched to a product yet', 'أصناف مش مربوطة بالسيستم', names.join(', ').slice(0, 200), true);

export async function call(url: string, init: RequestInit & { json?: unknown } = {}): Promise<Record<string, unknown>> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(url, { ...rest, ...(json !== undefined ? { method: rest.method || 'POST', body: JSON.stringify(json) } : {}), redirect: 'manual', signal: AbortSignal.timeout(20000),
                             headers: { accept: 'application/json', ...(json !== undefined ? { 'content-type': 'application/json' } : {}), ...rest.headers } });
  } catch { throw new PosError('It did not answer. Trying again shortly', 'السيستم مش بيرد'); }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { body = text ? JSON.parse(text) : {}; } catch { /* not JSON: a page or nothing */ }
  if (res.ok) return body;
  if (res.status === 401 || res.status === 403) throw keyRefused();
  if (res.status === 402) throw new PosError('Your subscription there has ended. Renew it, then try again', 'اشتراك سيستم الكاشير خلص، جددوه', '', true);
  if (res.status === 429 || res.status >= 500 || (res.status >= 300 && res.status < 400)) throw new PosError('It did not answer. Trying again shortly', 'السيستم مش بيرد', String(res.status));
  const errs = (body.errors as { details?: string; message?: string }[] | undefined)?.map?.(e => e.details || e.message).filter(Boolean).join(' · ');
  throw refused(errs || String(body.message || '') || `${res.status}`);
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export interface Line { pos_id: string; name: string; qty: number; unit: number; total: number; note: string; gift: boolean }

// the order's lines as the POS prices them. The full unit price goes with each
// line, choices included; the choices themselves are written as the line's note.
// Our VAT comes on top of our prices: a product whose tax the POS adds itself
// gets the price before that tax, any other gets it included, so the totals agree.
export function linesOf(c: Connection, o: PosOrder, items: Record<string, string>, spreadDiscount: boolean): Line[] {
  const missing = o.items.filter(i => !items[i.code]).map(i => i.name);
  if (missing.length) throw unmatched([...new Set(missing)]);
  const cat = new Map(c.catalog.map(x => [x.id, x]));
  const net = o.subtotal - (o.discount_total || 0);
  const off = spreadDiscount && o.subtotal > 0 ? net / o.subtotal : 1;
  const tax = o.vat && net > 0 ? 1 + o.vat / net : 1;
  return o.items.map(i => {
    const pos_id = items[i.code], qty = Number(i.quantity) || 1;
    const p = cat.get(pos_id), paid = i.gift ? 0 : Number(i.line_total ?? Number(i.unit_price || 0) * qty) * off * tax;
    const total = !p?.adds_tax ? paid : p.tax_added ? paid / (1 + p.tax_added / 100) : paid / tax;
    const picks = (i.choices || []).flatMap(x => (x.selected || []).map(s => s.name));
    return { pos_id, name: i.name, qty, unit: total / qty, total, gift: i.gift, note: [picks.join('، '), i.notes, i.gift ? 'هدية' : ''].filter(Boolean).join(' · ') };
  });
}

const FROM: Record<string, string> = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', assistant: 'مساعد ذكي', web: 'أونلاين', qr: 'QR', whatsapp: 'واتساب' };
export const orderTitle = (o: PosOrder) => `${o.order_no} ${FROM[o.source] || ''}`.trim();
export const byCard = (o: PosOrder) => o.payment_status === 'paid';
export const mode = (o: PosOrder): 'table' | 'pickup' | 'delivery' => (o.table ? 'table' : o.delivery_method === 'delivery' ? 'delivery' : 'pickup');

// everything the cashier needs that has no field of its own there
export const cashierNote = (c: Connection, o: PosOrder) => [
  `Everwake ${orderTitle(o)}`,
  o.table ? `ترابيزة ${o.table}` : mode(o) === 'delivery' ? `توصيل: ${o.address || ''}` : 'استلام من الفرع',
  o.location?.maps_url,
  [o.customer?.full_name, o.customer?.phone].filter(Boolean).join(' '),
  byCard(o) ? 'مدفوع أونلاين' : 'كاش',
  o.delivery_fee && !c.options.charge_id ? `التوصيل ${r2(o.delivery_fee)} مش محسوب هنا` : null,
  `الإجمالي ${r2(o.total)}`,
  o.notes ? `ملاحظات: ${o.notes}` : null
].filter(Boolean).join('\n');
export { r2 };
