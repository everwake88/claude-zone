import { NextResponse, type NextRequest } from 'next/server';
import { deliveryTo, networkRestaurant } from '@/lib/network';

export const dynamic = 'force-dynamic';

// Does this restaurant bring food here? An area's name, or the phone's
// location: the branch that would, its fee, minimum and time.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const r = await networkRestaurant(q.get('slug') || '');
  if (!r) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const num = (k: string) => { const v = q.get(k); const n = v ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
  const d = await deliveryTo(r, q.get('area'), num('lat'), num('lng'));
  if (d.anywhere) return NextResponse.json({ ok: true, anywhere: true });
  return NextResponse.json(d.ok ? { ok: true, zone: d.zone, branch: d.branch_code, fee: d.fee, min_order: d.min_order, eta_min: d.eta_min, eta_max: d.eta_max }
                                : { ok: false, error: 'OUT_OF_ZONE' });
}
