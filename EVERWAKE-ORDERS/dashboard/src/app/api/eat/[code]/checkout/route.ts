import { NextResponse, type NextRequest } from 'next/server';
import { cardLink, quoteOnline, type Mode } from '@/lib/network';
import { pingOutbox } from '@/lib/outbox';
import type { CartRequestLine, Short } from '@/lib/qr-pricing';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const text = (v: unknown, n: number) => typeof v === 'string' ? v.trim().slice(0, n) : '';

// An order from the restaurant's own page (or a cart an assistant put
// together): priced from the branch's menu, the fee and the minimum from its
// delivery area. By card it goes to Paymob; in cash the customer confirms it
// from their WhatsApp, unless the restaurant takes it straight away. With
// "quote" it only prices.
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const b = await req.json().catch(() => ({})) as {
    items?: CartRequestLine[]; quote?: boolean; fulfilment?: Mode; method?: 'card' | 'cash'; name?: string; phone?: string; reward?: string; notes?: string;
    address?: Record<string, unknown>; location?: { lat: number; lng: number } | null; cart?: string };
  const fulfilment: Mode = b.fulfilment === 'delivery' ? 'delivery' : 'pickup';
  const address = { area: text(b.address?.area, 120), street: text(b.address?.street, 160), building: text(b.address?.building, 60),
                    floor: text(b.address?.floor, 20), apartment: text(b.address?.apartment, 20), landmark: text(b.address?.landmark, 160) };
  const q = await quoteOnline(code, { items: b.items, fulfilment, area: address.area, location: b.location, phone: text(b.phone, 20), reward: b.reward });
  if (!q.ok || !q.priced) return NextResponse.json({ ok: false, error: q.error, detail: q.detail, short: q.short }, { status: b.quote ? 200 : 400 });
  const p = q.priced;
  if (b.quote) return NextResponse.json({
    ok: true, subtotal: p.subtotal, discount_total: p.discount_total, vat: p.vat, total: q.total, offers: p.applied_offers,
    gifts: p.lines.filter(l => l.gift).map(l => ({ name: l.item_name, quantity: l.quantity, unit: l.unit })), reward: q.reward,
    delivery: fulfilment === 'delivery' ? { fee: q.fee, known: q.fee_known, min_order: q.delivery?.min_order ?? null,
                                            out: q.delivery ? !q.delivery.ok : false } : null });

  const admin = adminClient();
  const { data, error } = await admin.rpc('online_checkout_create', { p: {
    code, fulfilment, payment_method: b.method === 'card' ? 'card' : 'cash', cart_token: text(b.cart, 64),
    cart: { items: p.lines, ...(q.reward_code ? { reward_code: q.reward_code } : {}) },
    totals: { subtotal: p.subtotal, discount_total: p.discount_total, applied_offers: p.applied_offers, vat: p.vat, total: p.total, delivery_discount: p.delivery_discount },
    customer: { full_name: text(b.name, 80), phone: text(b.phone, 20) }, address, location: b.location || null, notes: text(b.notes, 300) } });
  const c = data as { ok: boolean; error?: string; token?: string; payment_method?: string; min_order?: number; branch?: string; order_no?: string; items?: Short[] } | null;
  if (error || !c?.ok) return NextResponse.json({ ok: false, error: c?.error || 'FAILED', min_order: c?.min_order, branch: c?.branch, short: c?.items }, { status: 400 });
  if (c.order_no) await pingOutbox().catch(() => null);
  const res = NextResponse.json({ ok: true, token: c.token, ...(c.payment_method === 'card' ? await cardLink(c.token!) : {}) });
  // the assistant's link opens this order from now on, on this phone only
  const cart = text(b.cart, 64);
  if (/^[0-9a-f]{16,64}$/.test(cart)) res.cookies.set(`eat_c_${cart.slice(0, 12)}`, c.token!, { path: '/eat', httpOnly: true, sameSite: 'lax', secure: req.nextUrl.protocol === 'https:', maxAge: 172800 });
  return res;
}
