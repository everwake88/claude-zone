import { NextResponse } from 'next/server';
import { runPos } from '@/lib/pos';
import { sendDuePushes } from '@/lib/push';

export const dynamic = 'force-dynamic';

// n8n's minute job (the Outbox workflow) wakes this when "ready" pushes are
// due (a reminder, or an order moved somewhere other than this dashboard) or
// a cashier system has work: an order to send again, its stock to read.
// It only sends what is already due, so it needs no secret.
export const maxDuration = 60;
export async function POST() {
  const [push, pos] = await Promise.all([sendDuePushes(), runPos()]);
  return NextResponse.json({ ...push, pos });
}
export const GET = POST;
