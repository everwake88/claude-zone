import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// The guest's rating after the meal (the token in the address is the key).
// {stars, comment}: saved; a low one reaches the manager. {google: true}: they
// opened the Google review link.
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token)) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const body = await req.json().catch(() => null) as { stars?: number; comment?: string; google?: boolean } | null;
  const db = adminClient();
  if (body?.google) {
    await db.rpc('qr_feedback_google', { p_token: token });
    return NextResponse.json({ ok: true });
  }
  const stars = Math.round(Number(body?.stars));
  if (!(stars >= 1 && stars <= 5)) return NextResponse.json({ ok: false, error: 'STARS' }, { status: 400 });
  const comment = typeof body?.comment === 'string' ? body.comment.slice(0, 1000) : null;
  const { data, error } = await db.rpc('qr_feedback', { p_token: token, p_stars: stars, p_comment: comment });
  const r = data as { ok: boolean; error?: string; low?: boolean; google_url?: string | null } | null;
  if (error || !r?.ok) return NextResponse.json({ ok: false, error: r?.error || 'FAILED' }, { status: 400 });
  return NextResponse.json(r);
}
