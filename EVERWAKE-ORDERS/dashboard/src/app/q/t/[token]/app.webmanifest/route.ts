import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// The waiting page as a Home Screen app. An iPhone only delivers web push to
// a page added to the Home Screen, so the added icon opens this order's page,
// named after the restaurant, and "ring my phone" works from there.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token)) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  const { data } = await adminClient().rpc('qr_status', { p_token: token });
  const s = data as { ok: boolean; restaurant: { name_ar: string; name_en: string | null; language: string; color: string | null; logo_url: string | null } } | null;
  if (!s?.ok) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  const en = s.restaurant.language === 'en';
  const name = (en && s.restaurant.name_en) || s.restaurant.name_ar;
  const icons = [
    { src: '/app-icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/app-icon-512.png', sizes: '512x512', type: 'image/png' }
  ];
  return NextResponse.json({
    name, short_name: name.length > 14 ? name.slice(0, 14) : name,
    start_url: `/q/t/${token}`, scope: '/q/', display: 'standalone',
    dir: en ? 'ltr' : 'rtl', lang: en ? 'en' : 'ar',
    background_color: '#F1F2EF', theme_color: s.restaurant.color || '#0B222E',
    icons: s.restaurant.logo_url ? [{ src: s.restaurant.logo_url, sizes: 'any', purpose: 'any' }, ...icons] : icons
  }, { headers: { 'content-type': 'application/manifest+json', 'cache-control': 'no-store' } });
}
