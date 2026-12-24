import { NextResponse, type NextRequest } from 'next/server';
import { asMenu, runPos } from '@/lib/pos';
import { connect, mayConnect, why } from '@/lib/pos/connect';
import type { Connection, Named, Options } from '@/lib/pos/types';
import { adminClient, serverClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// One connected cashier system, from its settings page:
// save (branches, choices, on/off), refresh (its products and lists), menu (its products as a menu to review)
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const b = await req.json().catch(() => ({})) as { action?: string; branches?: Record<string, string>; options?: Options; status?: string };
  const db = adminClient();
  const { data } = await db.rpc('pos_connection', { p_id: /^[0-9a-f-]{36}$/i.test(id) ? id : null });
  const c = data as Connection | null;
  if (!c || !await mayConnect(c.tenant_id)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    if (b.action === 'refresh') return NextResponse.json({ ok: true, ...await connect(c.tenant_id, c.provider, { origin: req.nextUrl.origin }) });
    if (b.action === 'menu') {
      const menu = asMenu(c.catalog), count = menu.categories.reduce((n, x) => n + x.items.length, 0);
      if (!count) return NextResponse.json({ error: 'It has no products with a price yet' }, { status: 400 });
      const mine = await serverClient();        // as the signed-in user, like any import
      const { data: imp, error } = await mine.from('menu_imports').insert({ tenant_id: c.tenant_id, source_kind: 'pos', status: 'review', extracted: menu }).select('id').single();
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true, id: (imp as { id: string }).id, count });
    }
    if (b.action === 'save') {
      const place = new Map((c.lists.places || []).map(p => [p.id, p]));
      const { data: rows } = await db.from('branches').select('id').eq('tenant_id', c.tenant_id);
      const ours = new Set(((rows || []) as { id: string }[]).map(r => r.id));
      const branches: Record<string, Named> | undefined = b.branches && Object.fromEntries(Object.entries(b.branches).filter(([k, v]) => ours.has(k) && place.has(v)).map(([k, v]) => [k, place.get(v)!]));
      const o = b.options || {}, pay = (v?: string) => v === undefined ? {} : { v: (c.lists.payments || []).some(p => p.id === v) ? v : '' };
      const charge = c.provider === 'foodics' ? c.lists.charges || [] : c.catalog;
      const options: Options = {
        ...(typeof o.send_orders === 'boolean' ? { send_orders: o.send_orders } : {}), ...(typeof o.stock === 'boolean' ? { stock: o.stock } : {}), ...(typeof o.status === 'boolean' ? { status: o.status } : {}),
        ...(o.send_when === 'placed' || o.send_when === 'completed' ? { send_when: o.send_when } : {}),
        ...('v' in pay(o.pay_cash) ? { pay_cash: pay(o.pay_cash).v } : {}), ...('v' in pay(o.pay_card) ? { pay_card: pay(o.pay_card).v } : {}),
        ...(o.charge_id !== undefined ? { charge_id: charge.some(x => x.id === o.charge_id) ? o.charge_id : '' } : {}) };
      if (b.status === 'on' && !Object.keys(branches || c.branches).length) return NextResponse.json({ error: 'Choose which branch is which first' }, { status: 400 });
      const { error } = await db.rpc('pos_save', { p_tenant: c.tenant_id, p: { provider: c.provider, branches, options, config: { origin: req.nextUrl.origin }, status: b.status === 'on' || b.status === 'off' ? b.status : undefined } });
      if (error) throw new Error(error.message);
      if ((b.status || c.status) === 'on') await runPos();
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: 'Something is missing' }, { status: 400 });
  } catch (e) { return NextResponse.json({ error: why(e) }, { status: 400 }); }
}
