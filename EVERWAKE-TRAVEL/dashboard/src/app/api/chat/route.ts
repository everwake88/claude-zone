import { NextResponse } from 'next/server';
import { brand } from '@/lib/brand';
import { chat, CHANNEL, mayShow, say, VISITOR } from '@/lib/chat';
import { allow, ipOf } from '@/lib/limit';
import { MAX_FILE } from '@/lib/files';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const no = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });
/** ?c=<chat> alone: what the bubble on the agency's website needs. With &v=<visitor>&after=<id>: what is new in their chat. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams; const c = q.get('c') ?? '', v = q.get('v'); if (!CHANNEL.test(c)) return no('chat', 404);
  if (!allow(`chat-read:${ipOf(req.headers)}:${v ?? ''}`, 900, 600)) return no('slow', 429);
  if (v === null) {
    const x = await chat(c); const origin = req.headers.get('origin'); if (!x) return no('chat', 404); if (!mayShow(x, origin)) return no('site', 403);
    const b = brand(x.agency.profile.color); return NextResponse.json({ ok: true, name: x.agency.name, name_ar: x.agency.name_ar || x.agency.name, bg: b.bg, on: b.on }, { headers: { 'Access-Control-Allow-Origin': origin ?? '*', Vary: 'Origin', 'Cache-Control': 'public, max-age=300' } });
  }
  if (!VISITOR.test(v)) return no('visitor', 400); const x = await chat(c, v, Math.max(0, Number(q.get('after')) || 0)); if (!x) return no('chat', 404);
  return NextResponse.json({ ok: true, mode: x.mode, person: x.person, busy: x.busy && x.agent_on, messages: x.messages }, { headers: { 'Cache-Control': 'no-store' } });
}
export async function POST(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_FILE + 200_000) return no('size', 413);
  const f = await req.formData().catch(() => null); const s = (k: string) => { const x = f?.get(k); return typeof x === 'string' ? x : ''; };
  const c = s('c'), v = s('v'), id = s('id'); if (!f || !CHANNEL.test(c) || !VISITOR.test(v) || !/^[\w-]{8,60}$/.test(id)) return no('bad', 400);
  const ip = ipOf(req.headers); if (!allow(`chat:${v}`, 20, 120) || !allow(`chat-ip:${ip}`, 600, 600)) return no('slow', 429);
  const x = await chat(c, v); if (!x) return no('chat', 404);
  const file = f.get('file'); const up = file instanceof File && file.size > 0 ? file : null; if (up && !allow(`chat-file:${v}`, 15, 600)) return no('slow', 429);
  const text = s('text').trim().slice(0, 4000); if (!text && !up) return no('empty', 400);
  const r = await say(c, x, { visitor: v, id: `web-${id}`, name: s('name').trim().slice(0, 80), lang: s('lang') === 'en' ? 'en' : 'ar', text, file: up ? { name: up.name || 'file', data: Buffer.from(await up.arrayBuffer()), voice: up.type.startsWith('audio/'), mime: up.type.split(';')[0], seconds: Number(s('seconds')) || undefined } : undefined });
  return r.ok ? NextResponse.json(r) : no(r.why, 422);
}
