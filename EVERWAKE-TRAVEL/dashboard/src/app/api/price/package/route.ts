import { NextResponse, type NextRequest } from 'next/server';
import { meOrNull } from '@/lib/auth';
import { writeParts } from '@/lib/packages';
import type { Part } from '@/components/packages/types';
class Undo extends Error { constructor(public result: unknown) { super('undo'); } }
// What the package on screen would cost, before it is saved: the parts are written, priced by the same function
// customers' offers use, and the transaction is then taken back.
export async function POST(req: NextRequest) {
  const m = await meOrNull(); if (!m || !m.can('catalog_edit')) return NextResponse.json({ ok: false }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { id: string; nights: number; parts: Part[]; start: string; adults: number; ages: number[]; currency: string } | null; if (!b?.id || !/^\d{4}-\d{2}-\d{2}$/.test(b.start)) return NextResponse.json({ ok: false, reason: 'need_dates' });
  try {
    await m.db(async (d) => {
      const p = await d.one("update travel.packages set pricing_mode = 'components', nights = $2 where id = $1 returning id", [b.id, Math.max(1, Math.min(90, b.nights))]); if (!p) throw new Undo({ ok: false, reason: 'no_such_package' });
      await writeParts(d, m.agency.id, b.id, b.parts ?? [], b.nights); throw new Undo(await d.val('select travel.price_package($1, $2, $3, $4, null, null, null, null, $5)', [b.id, b.start, b.adults || 2, b.ages ?? [], b.currency || m.agency.quote_currency]));
    });
  } catch (e) {
    if (e instanceof Undo) { const r = e.result as { items?: Record<string, unknown>[] }; if (!m.can('profit')) r.items?.forEach((i) => { delete i.cost; delete i.source_cost; }); return NextResponse.json(r); }
    return NextResponse.json({ ok: false, reason: 'cannot_price' });
  }
}
