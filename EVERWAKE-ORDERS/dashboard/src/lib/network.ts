import 'server-only';
import { createIntention, type Prepared } from './paymob';
import { priceCart, type CartRequestLine, type Priced, type PricingContext, type Short } from './qr-pricing';
import { adminClient } from './supabase/server';

// Ordering online (020): one engine behind the restaurant's page, the
// directory and the AI assistants. The database decides the branch, the fee
// and the minimum; the prices come from the branch's menu, as for a QR code.

export type Mode = 'delivery' | 'pickup';
export interface NetworkBranch {
  code: string; name_ar: string; name_en: string | null; area_ar: string | null; address_ar: string | null; address_en: string | null;
  maps_url: string | null; lat: number | null; lng: number | null; phone: string | null; state: string; hours_text_ar: string | null;
  prep_minutes: number; pickup: boolean; delivery: boolean; km: number | null;
}
export interface NetworkCard {
  slug: string; kind?: 'restaurant' | 'supermarket'; name_ar: string; name_en: string | null; about_ar: string | null; about_en: string | null; cuisines: string[];
  currency: string; currency_symbol: string; language: string; logo_url: string | null; color: string | null; cover_url: string | null;
  open: boolean; branches: NetworkBranch[]; dishes: { name_ar: string; name_en: string | null; price: number | null }[];
  delivery_here: Delivery | null; delivery: boolean; pickup: boolean; min_price: number | null; rating: { stars: number; count: number } | null;
}
export interface NetworkZone {
  name_ar: string; name_en: string | null; areas: string[]; branch_code: string; fee: number | null; min_order: number | null;
  eta_min: number | null; eta_max: number | null;
}
export interface NetworkRestaurant extends NetworkCard {
  ok: true; listed: boolean; pay: { card: boolean; cash: boolean; cash_confirm: 'whatsapp' | 'direct' }; zones: NetworkZone[];
  hours: Record<string, unknown> | null; website: string | null; instagram: string | null; whatsapp: string | null; updated_at: string;
}
export interface Delivery {
  ok: boolean; error?: string; zone_id?: string; zone?: string; branch_id?: string; branch_code?: string; branch?: string;
  fee?: number | null; min_order?: number | null; eta_min?: number | null; eta_max?: number | null; state?: string;
}

type Where = 'on' | 'listed' | 'assistants';
export async function networkRestaurant(slug: string, where: Where = 'on'): Promise<NetworkRestaurant | null> {
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(slug)) return null;
  const { data } = await adminClient().rpc('network_restaurant', { p_slug: slug, p_where: where });
  return (data as { ok?: boolean } | null)?.ok ? data as NetworkRestaurant : null;
}
export async function networkMenu<T>(slug: string, branch: string | null, where: Where = 'on'): Promise<T | null> {
  const { data } = await adminClient().rpc('network_menu', { p_slug: slug, p_branch: branch, p_where: where });
  return (data as { ok?: boolean } | null)?.ok ? data as T : null;
}
export async function networkSearch(p: { terms?: string[]; area?: string | null; lat?: number; lng?: number; open_now?: boolean; mode?: Mode | null;
                                         where?: 'listed' | 'assistants'; limit?: number; offset?: number }) {
  const { data, error } = await adminClient().rpc('network_search', { p });
  if (error) throw new Error(error.message);
  return data as { total: number; restaurants: NetworkCard[] };
}

// Does this restaurant bring food here? An area's name, or a location: the
// branch that would, its fee, minimum and time. With no areas drawn it
// delivers around its branches, at the branch's own fee ("anywhere").
export async function deliveryTo(r: NetworkRestaurant, area: string | null, lat: number | null = null, lng: number | null = null): Promise<Delivery & { anywhere?: boolean }> {
  const admin = adminClient();
  const { data: t } = await admin.from('tenants').select('id').eq('slug', r.slug).single();
  const { data } = await admin.rpc('network_delivery', { p_tenant: t?.id, p_area: area?.slice(0, 120) || null, p_lat: lat, p_lng: lng });
  const d = data as Delivery;
  return !d?.ok && !r.zones.length ? { ok: true, anywhere: true } : d?.ok ? d : { ok: false, error: 'OUT_OF_ZONE' };
}

export interface OrderRequest {
  items?: CartRequestLine[]; fulfilment?: Mode; area?: string; location?: { lat: number; lng: number } | null; phone?: string; reward?: string;
}
export interface Quoted {
  ok: boolean; error?: string; detail?: string; min_order?: number; short?: Short[];
  priced?: Priced; ctx?: PricingContext; delivery?: Delivery | null; total?: number; fee?: number | null; fee_known?: boolean;
  reward?: Record<string, unknown> | null; reward_code?: string | null;
}
const point = (l: OrderRequest['location']) => l && Number.isFinite(l.lat) && Number.isFinite(l.lng) && Math.abs(l.lat) <= 90 && Math.abs(l.lng) <= 180 ? l : null;

// what this cart costs, brought to them or collected. A delivery whose area
// isn't known yet is priced without the fee, and says so (fee_known).
export async function quoteOnline(code: string, r: OrderRequest): Promise<Quoted> {
  if (!/^[0-9a-f]{6,20}$/.test(code)) return { ok: false, error: 'NOT_FOUND' };
  const admin = adminClient();
  const rewardCode = typeof r.reward === 'string' ? r.reward.trim().slice(0, 20) : '';
  const items = (Array.isArray(r.items) ? r.items : []).slice(0, 150);
  const { data } = await admin.rpc('qr_pricing_context', { p_code: code, p_phone: r.phone || null, p_reward: rewardCode || null, p_codes: items.map(l => String(l?.code)) });
  const ctx = data as PricingContext | null;
  if (!ctx?.ok) return { ok: false, error: ctx?.error || 'NOT_FOUND' };

  let delivery: Delivery | null = null;
  let fee: number | null = r.fulfilment === 'delivery' ? null : 0;
  const at = point(r.location);
  if (r.fulfilment === 'delivery' && (r.area || at)) {
    const { data: d } = await admin.rpc('network_delivery', {
      p_tenant: ctx.tenant_id, p_area: r.area?.slice(0, 120) || null, p_lat: at?.lat ?? null, p_lng: at?.lng ?? null, p_branch: ctx.branch_id });
    delivery = d as Delivery;
    if (delivery.ok) fee = delivery.fee ?? null;
    else {
      // no zones drawn: the branch's own fee goes everywhere it delivers
      const { count } = await admin.from('delivery_zones').select('id', { count: 'exact', head: true }).eq('tenant_id', ctx.tenant_id).eq('is_active', true);
      if (!count) {
        const { data: b } = await admin.from('branches').select('delivery_fee, min_order').eq('id', ctx.branch_id).single();
        fee = (b?.delivery_fee as number | null) ?? null;
        delivery = { ok: true, fee, min_order: (b?.min_order as number | null) ?? null };
      }
    }
  }
  const rw = ctx.reward?.ok && ctx.reward.promo_code ? ctx.reward : null;
  const priced = priceCart(ctx, items, rw ? [rw.promo_code!] : [], fee == null ? null : Number(fee));
  if (!priced.ok) return { ok: false, error: priced.error, detail: priced.detail, short: priced.short };
  const applied = !!rw && priced.applied_offers.some(o => String(o.id) === String(rw.offer_id));
  const net = fee == null ? null : Math.round((Number(fee) - priced.delivery_discount) * 100) / 100;
  return {
    ok: true, priced, ctx, delivery, fee: net, fee_known: net != null, total: Math.round((priced.total + (net || 0)) * 100) / 100,
    reward_code: applied ? rw!.code || null : null,
    reward: !rewardCode ? null : applied ? { ok: true, code: rw!.code, title_ar: rw!.title_ar, title_en: rw!.title_en }
      : rw ? { ok: false, code: rw.code, error: 'NOT_APPLIED', min_subtotal: rw.min_subtotal ?? null }
      : { ok: false, code: ctx.reward?.code || rewardCode.toUpperCase(), error: ctx.reward?.error || 'NOT_FOUND', usable_on: ctx.reward?.usable_on, expired_on: ctx.reward?.expired_on }
  };
}

// a checkout to be paid by card: Paymob's page, coming back to the order's page
export async function cardLink(token: string): Promise<{ pay_url?: string; pay_error?: string }> {
  const admin = adminClient();
  const { data } = await admin.rpc('qr_payment_prepare', { p_token: token });
  const p = data as Prepared | null;
  if (!p?.ok) return { pay_error: p?.error || 'NOT_CONNECTED' };
  try {
    const link = await createIntention(p);
    await admin.rpc('qr_payment_saved', { p_payment: p.payment_id, p_link: link.url, p_intention: link.id, p_provider_order: link.orderId });
    return { pay_url: link.url };
  } catch (e) {
    await admin.rpc('payment_link_failed', { p_payment: p.payment_id, p_error: e instanceof Error ? e.message : String(e) });
    return { pay_error: 'LINK_FAILED' };
  }
}

export const siteUrl = (fallback?: string) => (process.env.NEXT_PUBLIC_SITE_URL || fallback || 'https://orders.everwake.tech').replace(/\/+$/, '');
