// A sale at the shop's till. The basket is priced here from the branch's own prices and offers, then written once:
// the page sends the same `ref` when it tries again, so a dropped connection never sells a basket twice.
import type { NextRequest } from 'next/server';
import { priceCart } from '@/lib/qr-pricing';
import { adminClient, serverClient } from '@/lib/supabase/server';
import { tillContext, type TillCatalog, type TillRequest } from '@/lib/till';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => null) as TillRequest | null;
  if (!b?.tenant || !b.branch || !/^[\w-]{8,64}$/.test(String(b.ref || '')) || !['cash', 'card'].includes(b.paid_by) || !Array.isArray(b.lines) || !b.lines.length)
    return Response.json({ error: 'BAD_REQUEST' }, { status: 400 });
  const db = await serverClient();
  const { data: who } = await db.auth.getUser();
  if (!who.user) return Response.json({ error: 'SIGNED_OUT' }, { status: 401 });
  // read as the person at the till: the database refuses a branch that isn't theirs
  const codes = [...new Set(b.lines.map(l => String(l.code)))].slice(0, 150);
  const { data, error } = await db.rpc('till_catalog', { p_tenant: b.tenant, p_branch: b.branch, p_codes: codes });
  if (error || !data) return Response.json({ error: error?.code === '42501' ? 'NOT_ALLOWED' : error?.message || 'NOT_FOUND' }, { status: error?.code === '42501' ? 403 : 400 });
  const priced = priceCart(tillContext(data as TillCatalog, b.tenant, b.branch), b.lines.map(l => ({ code: String(l.code), quantity: Number(l.quantity) })));
  if (!priced.ok) return Response.json({ error: priced.error, detail: priced.detail }, { status: 422 });
  // the customer was told another total: the page reads the new prices and shows it before anyone pays
  if (Math.abs(priced.total - Number(b.total)) > 0.01) return Response.json({ error: 'PRICE_CHANGED', total: priced.total }, { status: 409 });
  const { data: saved, error: failed } = await adminClient().rpc('till_save', { p: {
    tenant_id: b.tenant, branch_id: b.branch, user_id: who.user.id, ref: b.ref, paid_by: b.paid_by, subtotal: priced.subtotal, discount: priced.discount_total, vat: priced.vat, total: priced.total,
    offers: priced.applied_offers, lines: priced.lines.map(l => ({ code: l.code, quantity: l.quantity, unit: l.unit, unit_price: l.unit_price, line_total: l.line_total, display_name: l.display_name, gift: !!l.gift })) } });
  if (failed) return Response.json({ error: failed.message }, { status: 500 });
  return Response.json(saved);
}
