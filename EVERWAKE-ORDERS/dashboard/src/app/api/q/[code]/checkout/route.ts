import { NextResponse, type NextRequest } from 'next/server';
import { createIntention, type Prepared } from '@/lib/paymob';
import { priceCart, type CartRequestLine, type PricingContext, type Short } from '@/lib/qr-pricing';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// A customer at the branch sends their cart from the QR menu. The server
// prices it from the branch's menu (never the browser's numbers), keeps it
// waiting for its money, and — paying by card — makes the Paymob checkout.
// Cash: the customer shows their ticket at the counter; the cashier's
// "paid" tap sends it to the kitchen. With "quote", it only prices the cart,
// so the cart shows the offers, VAT and total the customer will really pay.
// A reward code (the welcome gift, a friend's gift) prices its offer in; the
// order uses the code up only when that offer really applied.
export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[0-9a-f]{6,20}$/.test(code)) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const body = await req.json().catch(() => ({})) as {
    items?: CartRequestLine[]; method?: 'card' | 'cash'; name?: string; phone?: string; notes?: string; quote?: boolean; reward?: string };
  const admin = adminClient();
  const rewardCode = typeof body.reward === 'string' ? body.reward.trim().slice(0, 20) : '';
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 150);
  const { data: ctxData, error } = await admin.rpc('qr_pricing_context', {
    p_code: code, p_phone: body.phone || null, p_reward: rewardCode || null, p_codes: items.map(l => String(l?.code)) });
  const ctx = ctxData as PricingContext | null;
  if (error || !ctx?.ok) return NextResponse.json({ ok: false, error: ctx?.error || 'NOT_FOUND' }, { status: 404 });

  const rw = ctx.reward && ctx.reward.ok && ctx.reward.promo_code ? ctx.reward : null;
  const priced = priceCart(ctx, items, rw ? [rw.promo_code!] : []);
  if (!priced.ok) return NextResponse.json({ ok: false, error: priced.error, detail: priced.detail, short: priced.short }, { status: body.quote ? 200 : 400 });
  const rewardApplied = !!rw && priced.applied_offers.some(o => String(o.id) === String(rw.offer_id));
  // what the cart says about the code: used here, or why not
  const reward = !rewardCode ? null : rewardApplied ? { ok: true, code: rw!.code, title_ar: rw!.title_ar, title_en: rw!.title_en }
    : rw ? { ok: false, code: rw.code, error: 'NOT_APPLIED', min_subtotal: rw.min_subtotal ?? null }
    : { ok: false, code: ctx.reward?.code || rewardCode.toUpperCase(), error: ctx.reward?.error || 'NOT_FOUND',
        usable_on: ctx.reward?.usable_on, expired_on: ctx.reward?.expired_on };
  if (body.quote) return NextResponse.json({
    ok: true, subtotal: priced.subtotal, discount_total: priced.discount_total, vat: priced.vat, total: priced.total,
    offers: priced.applied_offers, gifts: priced.lines.filter(l => l.gift).map(l => ({ name: l.item_name, quantity: l.quantity, unit: l.unit })),
    reward });

  const { data: made, error: e2 } = await admin.rpc('qr_checkout_create', { p: {
    code, cart: { items: priced.lines, ...(rewardApplied ? { reward_code: rw!.code } : {}) }, payment_method: body.method === 'card' ? 'card' : 'cash',
    totals: { subtotal: priced.subtotal, discount_total: priced.discount_total, applied_offers: priced.applied_offers,
              vat: priced.vat, total: priced.total },
    customer: { full_name: (body.name || '').slice(0, 60), phone: (body.phone || '').slice(0, 20) },
    notes: (body.notes || '').slice(0, 300) } });
  const c = made as { ok: boolean; error?: string; token?: string; ticket?: number; total?: number; hours?: string; items?: Short[] } | null;
  if (e2 || !c?.ok) return NextResponse.json({ ok: false, error: c?.error || e2?.message, hours: c?.hours, short: c?.items }, { status: 400 });
  if (body.method !== 'card') return NextResponse.json({ ok: true, token: c.token, ticket: c.ticket, total: c.total });

  // by card: Paymob's checkout, coming back to the waiting page
  const { data: prep } = await admin.rpc('qr_payment_prepare', { p_token: c.token });
  const p = prep as Prepared | null;
  if (!p?.ok) return NextResponse.json({ ok: true, token: c.token, pay_error: p?.error || 'NOT_CONNECTED' });
  try {
    const link = await createIntention(p);
    await admin.rpc('qr_payment_saved', { p_payment: p.payment_id, p_link: link.url, p_intention: link.id, p_provider_order: link.orderId });
    return NextResponse.json({ ok: true, token: c.token, pay_url: link.url });
  } catch (e) {
    await admin.rpc('payment_link_failed', { p_payment: p.payment_id, p_error: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ ok: true, token: c.token, pay_error: 'LINK_FAILED' });
  }
}
