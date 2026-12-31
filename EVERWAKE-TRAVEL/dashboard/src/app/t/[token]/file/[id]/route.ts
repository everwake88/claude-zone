import { forAgency, forPublic } from '@/lib/db';
import { open } from '@/lib/files';
// a ticket or voucher the agency issued for this trip: only what is on the trip page, only with the trip's link
export async function GET(_: Request, { params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params; const v = /^[0-9a-f-]{36}$/.test(id) ? await forPublic((d) => d.val<{ agency_id: string; issued: { id: string }[] | null } | null>('select travel.trip_view($1)', [token])) : null;
  if (!v?.issued?.some((x) => x.id === id)) return new Response('Not found', { status: 404 });
  const f = await forAgency(v.agency_id, async (d) => { const r = await d.one<{ file_id: string }>('select file_id from travel.documents where id = $1', [id]); return r ? open(d, r.file_id, null) : null; }); if (!f) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(f.data), { headers: { 'Content-Type': f.mime, 'Content-Length': String(f.data.length), 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } });
}
