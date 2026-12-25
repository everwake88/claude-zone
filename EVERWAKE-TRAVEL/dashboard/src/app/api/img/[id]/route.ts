import { asSystem } from '@/lib/db';
// pictures that are public on purpose: hotels, packages, landing pages
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/.test(id)) return new Response(null, { status: 404 });
  const f = await asSystem((d) => d.one<{ mime: string; bytes: Buffer }>('select mime, bytes from travel.files where id = $1 and public', [id]));
  if (!f?.mime.startsWith('image/')) return new Response(null, { status: 404 });
  return new Response(new Uint8Array(f.bytes), { headers: { 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' } });
}
