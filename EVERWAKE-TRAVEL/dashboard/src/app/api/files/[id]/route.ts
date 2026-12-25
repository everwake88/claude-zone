import type { NextRequest } from 'next/server';
import { meOrNull } from '@/lib/auth';
import { fileQueryOk } from '@/lib/crypto';
import { asSystem } from '@/lib/db';
import { open } from '@/lib/files';
// a private file: for a signed-in colleague of the same agency, or with a signed address that expires. Every opening is written down.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/.test(id)) return new Response('Not found', { status: 404 });
  const q = req.nextUrl.searchParams; const signed = fileQueryOk(id, q.get('e'), q.get('k'));
  let f: Awaited<ReturnType<typeof open>> = null;
  if (signed) f = await asSystem((d) => open(d, id, null));
  else { const m = await meOrNull(); if (!m || !(m.can('documents') || m.can('bookings') || m.can('payments') || m.can('inbox'))) return new Response('Sign in first', { status: 401 }); f = await m.db((d) => open(d, id, m.uid)); }
  if (!f) return new Response('This file is no longer kept here.\nلم يعد هذا الملف محفوظاً هنا.', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  return new Response(new Uint8Array(f.data), { headers: { 'Content-Type': f.mime, 'Content-Length': String(f.data.length), 'Content-Disposition': `${q.has('download') ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" } });
}
