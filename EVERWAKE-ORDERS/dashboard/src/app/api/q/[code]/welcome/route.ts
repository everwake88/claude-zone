import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// The welcome gift on the QR menu. GET ?ref=: whose link this is and the
// friend's gift. POST {name, phone, birthday?, email?, opt_in, ref?}: the guest
// claims it and gets their own code (also sent on WhatsApp).
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const ref = req.nextUrl.searchParams.get('ref') || '';
  if (!/^[0-9a-f]{6,20}$/.test(code) || !/^[A-Za-z0-9-]{4,16}$/.test(ref)) return NextResponse.json({ ok: false });
  const { data } = await adminClient().rpc('qr_referral_info', { p_code: code, p_ref: ref });
  return NextResponse.json(data || { ok: false });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[0-9a-f]{6,20}$/.test(code)) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const b = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!b) return NextResponse.json({ ok: false, error: 'NAME' }, { status: 400 });
  const s = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
  const { data, error } = await adminClient().rpc('qr_claim_reward', { p_code: code, p: {
    name: s(b.name, 60), phone: s(b.phone, 20), email: s(b.email, 120), birthday: s(b.birthday, 10),
    opt_in: b.opt_in === true, ref: s(b.ref, 16) } });
  const r = data as { ok: boolean; error?: string } | null;
  if (error || !r?.ok) return NextResponse.json({ ok: false, error: r?.error || 'FAILED' }, { status: 400 });
  return NextResponse.json(r);
}
