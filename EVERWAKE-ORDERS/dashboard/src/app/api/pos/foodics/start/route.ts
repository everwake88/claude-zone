import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { foodicsAuthorize, foodicsConfigured } from '@/lib/pos/foodics';
import { mayConnect } from '@/lib/pos/connect';
import { serverClient } from '@/lib/supabase/server';
import type { TenantSummary } from '@/lib/types';

export const dynamic = 'force-dynamic';

// "Connect Foodics": from the settings page (?tenant=), or from Foodics' own
// marketplace (the install address given to them). The restaurant travels in a
// cookie beside a one-time word, so nobody can hand us someone else's sign-in.
export async function GET(req: NextRequest) {
  const { origin, searchParams } = req.nextUrl;
  if (!foodicsConfigured()) return NextResponse.redirect(new URL('/', origin));
  const db = await serverClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL(`/login?next=${encodeURIComponent('/api/pos/foodics/start')}`, origin));
  const mine = ((await db.rpc('my_tenants')).data || []) as TenantSummary[];
  const r = mine.find(t => t.id === searchParams.get('tenant')) || (mine.length === 1 ? mine[0] : null);
  if (!r) return NextResponse.redirect(new URL('/?go=settings/pos', origin));      // several restaurants: they choose
  if (!await mayConnect(r.id)) return NextResponse.redirect(new URL(`/r/${r.slug}`, origin));
  const state = randomBytes(24).toString('hex');
  const res = NextResponse.redirect(foodicsAuthorize(state));
  res.cookies.set('pos_connect', JSON.stringify({ state, tenant: r.id, slug: r.slug }), { httpOnly: true, secure: origin.startsWith('https'), sameSite: 'lax', path: '/api/pos/foodics', maxAge: 900 });
  return res;
}
