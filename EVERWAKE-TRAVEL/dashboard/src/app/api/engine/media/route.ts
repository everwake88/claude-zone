import { NextResponse } from 'next/server';
import { fromEngine } from '@/lib/engine-key';
import { understand, type Incoming } from '@/lib/media';
export const dynamic = 'force-dynamic';
export const maxDuration = 90;
const ID = /^[0-9a-f-]{36}$/i;
/** n8n: "these files just came in" → what was said, shown or sent is written on each message, and n8n goes on to the agent */
export async function POST(req: Request) {
  if (!(await fromEngine(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const b = (await req.json().catch(() => null)) as { agency_id?: string; conversation_id?: string; channel_id?: string; files?: Incoming[] } | null;
  if (!b || ![b.agency_id, b.conversation_id, b.channel_id].every((x) => ID.test(x ?? '')) || !Array.isArray(b.files)) return NextResponse.json({ ok: false }, { status: 400 });
  return NextResponse.json({ ok: true, understood: await understand(b.agency_id!, b.conversation_id!, b.channel_id!, b.files.filter((f) => Number.isInteger(f?.message_id) && ['voice', 'image', 'document'].includes(f.kind))) });
}
