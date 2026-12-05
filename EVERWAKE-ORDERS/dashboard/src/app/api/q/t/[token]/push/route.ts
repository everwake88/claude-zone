import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// The waiting page's "ring my phone": it saves this phone's push subscription
// against the order (the token in the address is the key). {seen: true}: the
// page is open on "ready", so the reminder a minute later is not needed.
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token)) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const body = await req.json().catch(() => null) as { subscription?: unknown; lang?: string; seen?: boolean } | null;
  const db = adminClient();
  if (body?.seen) {
    await db.rpc('qr_push_seen', { p_token: token });
    return NextResponse.json({ ok: true });
  }
  if (!body?.subscription || typeof body.subscription !== 'object') return NextResponse.json({ ok: false, error: 'BAD_SUBSCRIPTION' }, { status: 400 });
  // the dashboard that sends the push (n8n's minute job wakes this address for the reminder)
  const origin = (process.env.NEXT_PUBLIC_SITE_URL || req.nextUrl.origin).replace(/\/+$/, '');
  const { data, error } = await db.rpc('qr_push_subscribe', {
    p_token: token, p_sub: body.subscription, p_lang: body.lang === 'en' ? 'en' : 'ar', p_origin: origin });
  const r = data as { ok: boolean; error?: string } | null;
  if (error || !r?.ok) return NextResponse.json({ ok: false, error: r?.error || 'FAILED' }, { status: 400 });
  return NextResponse.json({ ok: true });
}
