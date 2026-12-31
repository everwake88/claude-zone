import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell/Shell';
import { TenantProvider } from '@/components/tenant';
import { serverClient } from '@/lib/supabase/server';
import type { Brand, StockSettings, TenantSummary } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function RestaurantLayout({ children, params }: { children: ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = await serverClient();
  // the restaurants and this one's logo and colours together, so the sidebar and the theme are there on the first paint
  const [{ data }, { data: profile }, { data: admin }] = await Promise.all([
    db.rpc('my_tenants'),
    db.from('tenants').select('profile, stock:settings->stock').eq('slug', slug).maybeSingle(),
    db.rpc('is_platform_admin')
  ]);
  const tenants = (data || []) as TenantSummary[];
  const tenant = tenants.find(t => t.slug === slug);
  if (!tenant) notFound();
  const row = profile as { profile?: { brand?: Brand }; stock?: Partial<StockSettings> | null } | null;
  const brand = row?.profile?.brand || {};
  return (
    <TenantProvider tenant={tenant} tenants={tenants} initialBrand={brand} initialStock={row?.stock || undefined} isAdmin={admin === true}>
      <Shell>{children}</Shell>
    </TenantProvider>
  );
}
