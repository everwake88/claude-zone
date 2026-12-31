import { NextResponse } from 'next/server';
import { asSystem } from '@/lib/db';
export const dynamic = 'force-dynamic';
/** for an uptime monitor: 200 when the database answers and n8n's clock is running, 503 with the part that is not.
 *  It says nothing about any agency. ?only=dashboard leaves the clock out (for the container's own health check) */
export async function GET(req: Request) {
  const only = new URL(req.url).searchParams.get('only') === 'dashboard'; let database = false, clock: 'running' | 'stopped' | 'never ran' = 'never ran';
  try { const at = await asSystem((d) => d.one<{ ran: boolean; late: boolean }>("select clock_at is not null as ran, coalesce(clock_at < now() - interval '3 minutes', true) as late from travel.platform")); database = true; if (at?.ran) clock = at.late ? 'stopped' : 'running'; } catch { /* said below */ }
  const ok = database && (only || clock === 'running');
  return NextResponse.json({ ok, database, ...(only ? {} : { clock }) }, { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
