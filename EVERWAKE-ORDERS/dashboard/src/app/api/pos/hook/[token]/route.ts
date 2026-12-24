import { NextResponse, type NextRequest } from 'next/server';
import { runPos } from '@/lib/pos';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// "Something changed there": /api/pos/hook/<the connection's token> from Loyverse
// or Odoo, /api/pos/hook/foodics for every restaurant on our Foodics app.
// What the notice says is never trusted: it only makes us look now, with our
// own key, instead of within five minutes (at most once every ten seconds).
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const b = await req.json().catch(() => ({})) as { business?: { reference?: number | string } };
  const { data } = await adminClient().rpc('pos_nudge', { p_token: token.slice(0, 80), p_reference: b.business?.reference == null ? null : String(b.business.reference) });
  if (data) await runPos();
  return NextResponse.json({ ok: true });
}
