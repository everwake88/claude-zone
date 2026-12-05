import { NextResponse } from 'next/server';
import { pingOutbox } from '@/lib/outbox';
import { sendDuePushes } from '@/lib/push';
import { serverClient } from '@/lib/supabase/server';

// The dashboard queued a reply, a status message or "we're back": send it now —
// and a QR order just marked ready rings its customer's phone (019).
export async function POST() {
  const db = await serverClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  const [outbox, push] = await Promise.all([pingOutbox(), sendDuePushes()]);
  return NextResponse.json({ ...outbox, push });
}
