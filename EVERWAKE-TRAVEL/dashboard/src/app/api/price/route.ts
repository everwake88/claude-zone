import { NextResponse, type NextRequest } from 'next/server';
import { meOrNull } from '@/lib/auth';
// prices a list of lines for one party, exactly as the saved offer will
export async function POST(req: NextRequest) {
  const m = await meOrNull(); if (!m || !(m.can('sales') || m.can('catalog_edit'))) return NextResponse.json([], { status: 401 });
  const b = (await req.json().catch(() => null)) as { items?: unknown[]; adults?: number; ages?: number[]; rooms?: number | null; currency?: string } | null; const items = (b?.items ?? []).slice(0, 40);
  const cost = m.can('profit');
  const out = await m.db(async (d) => { const r = []; for (const s of items) {
    const x = await d.val<{ ok: boolean; items?: Record<string, unknown>[]; reason?: string; unpriced?: unknown[] }>('select travel.price_spec($1, $2, $3, $4, $5, $6)', [m.agency.id, JSON.stringify(s), b!.adults ?? 2, b!.ages ?? [], b!.rooms ?? null, b!.currency || m.agency.quote_currency]).catch(() => ({ ok: false, reason: 'need_dates' }));
    if (!cost && 'items' in x) x.items?.forEach((i) => { delete i.cost; delete i.source_cost; }); r.push(x); if (!x.ok && x.reason === 'need_dates') break; } return r; });
  return NextResponse.json(out);
}
