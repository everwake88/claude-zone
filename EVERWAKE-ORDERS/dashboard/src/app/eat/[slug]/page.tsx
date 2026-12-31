import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import type { OnlineInfo } from '@/components/qr/OnlineOrder';
import { QrMenu, type QrMenuData } from '@/components/qr/QrMenu';
import { serverLang } from '@/lib/i18n-server';
import { menuJsonLd } from '@/lib/json-ld';
import { networkMenu, networkRestaurant, siteUrl } from '@/lib/network';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const load = cache((slug: string) => networkRestaurant(slug));
type Query = Record<string, string | undefined>;

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const r = await load((await params).slug);
  if (!r) return { title: 'Everwake', robots: { index: false } };
  const en = (await serverLang()) === 'en';
  const name = (en && r.name_en) || r.name_ar;
  const title = r.kind === 'supermarket' ? (en ? `${name}: groceries delivered, order online` : `${name}: اطلب طلبات البيت أونلاين`)
    : en ? `${name}: menu, prices and online ordering` : `منيو ${name} وأسعاره والطلب أونلاين`;
  const areas = [...new Set(r.zones.flatMap(z => z.areas.filter(a => /[\u0600-\u06FF]/.test(a) !== en)))].slice(0, 6).join('، ');
  const description = [(en && r.about_en) || r.about_ar, areas && (en ? `Delivers to ${areas}` : `توصيل لـ ${areas}`)].filter(Boolean).join('. ').slice(0, 300)
    || title;
  return {
    title, description, metadataBase: new URL(siteUrl()), alternates: { canonical: `/eat/${r.slug}`, languages: { ar: `/eat/${r.slug}`, en: `/eat/${r.slug}?lang=en` } },
    robots: r.listed ? undefined : { index: false },
    icons: r.logo_url ? { icon: r.logo_url } : undefined,
    openGraph: { title: name, description, url: `/eat/${r.slug}`, images: r.cover_url ? [r.cover_url] : undefined, type: 'website' }
  };
}
export async function generateViewport({ params }: { params: Promise<{ slug: string }> }): Promise<Viewport> {
  return { themeColor: (await load((await params).slug))?.color || '#0B222E' };
}

// The restaurant's own ordering page: its live menu, delivery or pickup, card or cash
export default async function EatPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Query> }) {
  const { slug } = await params;
  const q = await searchParams;
  const r = await load(slug);
  if (!r) notFound();
  const branch = q.branch && r.branches.some(b => b.code === q.branch) ? q.branch : null;
  const m = await networkMenu<QrMenuData & { code: string }>(slug, branch);
  if (!m) notFound();

  let cart: OnlineInfo['start'] = { mode: q.mode === 'pickup' || q.mode === 'delivery' ? q.mode : null, area: q.area?.slice(0, 120) || null, cart: null, channel: null, lines: [] };
  if (q.cart && /^[0-9a-f]{16,64}$/.test(q.cart)) {
    const { data } = await adminClient().rpc('web_cart_open', { p_token: q.cart });
    const c = data as { ok: boolean; slug?: string; fulfilment?: 'delivery' | 'pickup' | null; area?: string | null; channel?: string; checkout_token?: string | null; lines?: OnlineInfo['start']['lines'] } | null;
    if (c?.ok && c.slug === slug && !c.checkout_token) cart = { mode: c.fulfilment || cart.mode, area: c.area || cart.area, cart: q.cart, channel: c.channel || null, lines: c.lines || [] };
  }
  const online: OnlineInfo = {
    slug, branch: m.branch.code, delivery: r.delivery && r.branches.some(b => b.delivery), pickup: r.pickup && r.branches.some(b => b.pickup), listed: r.listed,
    cover_url: r.cover_url, about_ar: r.about_ar, about_en: r.about_en, cuisines: r.cuisines, branches: r.branches, zones: r.zones, confirm: r.pay.cash_confirm, start: cart
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: menuJsonLd(r, m, siteUrl()) }} />
      <QrMenu key={m.code} data={m} code={m.code} initialLang={await serverLang()} online={online} rating={r.rating} />
    </>
  );
}
