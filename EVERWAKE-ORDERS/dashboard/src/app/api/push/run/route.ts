import { NextResponse } from 'next/server';
import { sendDuePushes } from '@/lib/push';

export const dynamic = 'force-dynamic';

// n8n's minute job (the Outbox workflow) wakes this when "ready" pushes are
// due: a reminder, or an order moved somewhere other than this dashboard.
// It only sends what is already due, so it needs no secret.
export async function POST() {
  return NextResponse.json(await sendDuePushes());
}
export const GET = POST;
