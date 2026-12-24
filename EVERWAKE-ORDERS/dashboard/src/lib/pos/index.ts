import 'server-only';
import type { ExtractedMenu } from '../types';
import { adminClient } from '../supabase/server';
import { foodics } from './foodics';
import { loyverse } from './loyverse';
import { odoo } from './odoo';
import { PosError, type CatalogItem, type Connection, type OpenRef, type Pos, type PosOrder, type Provider } from './types';

// Carries orders to the restaurants' cashier systems and brings back what
// changed there. Woken right after an order is placed or moved
// (/api/outbox/ping) and every minute by n8n (/api/push/run).
export const POS: Record<Provider, Pos> = { foodics, odoo, loyverse };
interface Job { id: number; kind: 'order' | 'cancel'; attempts: number; connection: Connection; pos_ref: string | null; reason: string | null; order: PosOrder; items: Record<string, string> }

const failed = (e: unknown) => e instanceof PosError ? { error: e.message, error_ar: e.detail ? `${e.ar}: ${e.detail}` : e.ar, final: e.final }
  : (console.error('pos', e), { error: 'Something went wrong on our side. Trying again', error_ar: 'مشكلة عندنا، بنحاول تاني', final: false });
// one connection at a time per account, several accounts side by side
async function byConnection<T extends { connection: Connection }>(list: T[], each: (x: T) => Promise<void>) {
  const groups = new Map<string, T[]>();
  for (const x of list) groups.set(x.connection.id, [...(groups.get(x.connection.id) || []), x]);
  await Promise.all([...groups.values()].map(async g => { for (const x of g) await each(x); }));
}

export async function runPos(): Promise<{ sent: number; failed: number; pulled: number }> {
  const client = adminClient();
  // our own database refusing is our problem to see, not something to pass over
  const db = { rpc: async (fn: string, args: Record<string, unknown>) => { const r = await client.rpc(fn, args); if (r.error) throw new Error(`${fn}: ${r.error.message}`); return r; }, from: client.from.bind(client) };
  const out = { sent: 0, failed: 0, pulled: 0 };
  const { data } = await db.rpc('pos_claim', { p_limit: 20 });
  await byConnection((data || []) as Job[], async j => {
    const pos = POS[j.connection.provider];
    try {
      let done: { pos_ref?: string; pos_no?: string; skip?: boolean } = {};
      if (j.kind === 'order') {
        // it was cancelled while waiting: nothing to send
        if (['cancelled', 'rejected'].includes((j.order as unknown as { status: string }).status)) done = { skip: true };
        else { const r = await pos.send(j.connection, j.order, j.items, j.attempts > 1); done = { pos_ref: r.ref, pos_no: r.no }; }
      } else if (j.pos_ref) await pos.cancel(j.connection, j.pos_ref, j.reason);
      else done = { skip: true };
      await db.rpc('pos_result', { p: { id: j.id, ok: true, ...done } }); out.sent++;
    } catch (e) { await db.rpc('pos_result', { p: { id: j.id, ok: false, ...failed(e) } }); out.failed++; }
  });
  const { data: due } = await db.rpc('pos_pull_claim', { p_limit: 5 });
  await Promise.all(((due || []) as (Connection & { open_refs: OpenRef[] })[]).map(async c => {
    try {
      const pos = POS[c.provider];
      if (c.options.stock ?? c.provider === 'foodics') await db.rpc('pos_stock', { p_id: c.id, p_rows: await pos.stock(c) });
      if (c.options.status !== false && c.open_refs.length) for (const s of await pos.statuses(c, c.open_refs)) await db.rpc('pos_order_status', { p_id: c.id, p_ref: s.ref, p_status: s.status, p_note: null });
      await db.from('pos_connections').update({ last_ok_at: new Date().toISOString(), last_error: null }).eq('id', c.id); out.pulled++;
    } catch (e) { await db.from('pos_connections').update({ last_error: failed(e).error.slice(0, 300) }).eq('id', c.id); }
  }));
  return out;
}

// their products as a menu to review, like any other import
export function asMenu(list: CatalogItem[]): ExtractedMenu {
  const cats = new Map<string, ExtractedMenu['categories'][number]>();
  for (const p of list.filter(x => x.available && x.price != null && x.price > 0)) {
    const name = p.category || 'أصناف';
    if (!cats.has(name)) cats.set(name, { name_ar: name, name_en: /^[\x00-\x7F]+$/.test(name) ? name : null, items: [] });
    cats.get(name)!.items.push({ name_ar: p.name, name_en: p.name_en || (/^[\x00-\x7F]+$/.test(p.name) ? p.name : null), description_ar: p.description || null, price: p.price, unit: 'portion', is_signature: false, aliases: [], tags: [], options: [] });
  }
  return { categories: [...cats.values()] };
}
export { PosError };
