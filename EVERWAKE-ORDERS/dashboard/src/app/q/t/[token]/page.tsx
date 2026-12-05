import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { QrWaiting, type QrStatus } from '@/components/qr/QrWaiting';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const load = cache(async (token: string) => {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const { data } = await adminClient().rpc('qr_status', { p_token: token });
  const s = data as QrStatus | null;
  return s?.ok ? s : null;
});

// The page can be added to the Home Screen (an iPhone rings only from there):
// its own manifest, the restaurant's name and icon.
export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const s = await load(token);
  const name = s ? ((s.restaurant.language === 'en' && s.restaurant.name_en) || s.restaurant.name_ar) : 'طلبك';
  return {
    title: name, robots: { index: false },
    manifest: s ? `/q/t/${token}/app.webmanifest` : undefined,
    appleWebApp: { capable: true, title: name, statusBarStyle: 'default' },
    icons: { apple: s?.restaurant.logo_url || '/app-icon-192.png' }
  };
}

export async function generateViewport({ params }: { params: Promise<{ token: string }> }): Promise<Viewport> {
  const s = await load((await params).token);
  return { themeColor: s?.restaurant.color || '#0B222E' };
}

// The customer's waiting page (Paymob comes back here after a card payment)
export default async function QrWaitingPage({ params, searchParams }:
  { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const q = await searchParams;
  const s = await load(token);
  if (!s) notFound();
  // Paymob says on the way back whether the card went through
  const payFailed = q.pay === 'failed' || q.success === 'false';
  // the language the guest picked on the menu (a notification tap or Paymob's return has no other way to say it)
  const picked = (await cookies()).get('qr_lang')?.value;
  const lang = picked === 'en' || picked === 'ar' ? picked : s.restaurant.language === 'en' ? 'en' : 'ar';
  return <QrWaiting token={token} initial={s} payFailed={payFailed} lang={lang} />;
}
