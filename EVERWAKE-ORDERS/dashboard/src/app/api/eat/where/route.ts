import { NextResponse, type NextRequest } from 'next/server';
import { networkRestaurant, type Delivery } from '@/lib/network';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// Does this restaurant bring food here? An area's name, or the phone's
// location: the branch that would, its fee, minimum and time.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const r = await networkRestaurant(q.get('slug') || '');
  if (!r) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const num = (k: string) => { const v = q.get(k); const n = v ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
  const admin = adminClient();
  const { data: t } = await admin.from('tenants').select('id').eq('slug', r.slug).single();
  const { data } = await admin.rpc('network_delivery', { p_tenant: t?.id, p_area: q.get('area')?.slice(0, 120) || null, p_lat: num('lat'), p_lng: num('lng') });
  const d = data as Delivery;
  // no areas drawn: it delivers around its branches at the branch's own fee
  if (!d.ok && !r.zones.length) return NextResponse.json({ ok: true, anywhere: true });
  return NextResponse.json(d.ok ? { ok: true, zone: d.zone, branch: d.branch_code, fee: d.fee, min_order: d.min_order, eta_min: d.eta_min, eta_max: d.eta_max }
                                : { ok: false, error: 'OUT_OF_ZONE' });
}
