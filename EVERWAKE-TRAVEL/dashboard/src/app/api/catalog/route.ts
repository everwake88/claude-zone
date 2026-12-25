import { NextResponse, type NextRequest } from 'next/server';
import { meOrNull } from '@/lib/auth';
// the offer builder's search: the same functions the agent uses, with costs shown to those who may see profit
const FN = { hotels: 'search_hotels', flights: 'search_flights', services: 'search_services', packages: 'search_packages' } as const;
export async function POST(req: NextRequest) {
  const m = await meOrNull(); if (!m || !m.can('sales')) return NextResponse.json({ ok: false }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { what?: keyof typeof FN; args?: Record<string, unknown> } | null; const fn = b?.what ? FN[b.what] : null;
  if (!fn) return NextResponse.json({ ok: false }, { status: 400 });
  try { return NextResponse.json(await m.db((d) => d.val(`select travel.${fn}($1, $2, $3)`, [m.agency.id, JSON.stringify(b!.args ?? {}), m.can('profit')]))); }
  catch { return NextResponse.json({ ok: false, reason: 'need_dates' }); }
}
