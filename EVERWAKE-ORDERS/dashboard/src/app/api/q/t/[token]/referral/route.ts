import { NextResponse, type NextRequest } from 'next/server';
import { adminClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

// "Give a friend a gift": the guest's own link and what each of them gets
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{64}$/.test(token)) return NextResponse.json({ ok: false, error: 'NOT_FOUND' }, { status: 404 });
  const { data } = await adminClient().rpc('qr_referral', { p_token: token });
  return NextResponse.json(data || { ok: false }, { headers: { 'cache-control': 'no-store' } });
}
