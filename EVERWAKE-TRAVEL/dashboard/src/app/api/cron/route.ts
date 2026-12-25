import { NextResponse } from 'next/server';
import { asSystem } from '@/lib/db';
import { fromEngine } from '@/lib/engine-key';
import { runConnector } from '@/lib/connect/run';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
/** once a minute, from n8n: the agencies' own systems whose turn has come, or that have a new booking waiting to be written back */
export async function POST(req: Request) {
  if (!(await fromEngine(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const until = Date.now() + 46_000; let ran = 0, failed = 0;
  while (Date.now() < until - 8000) {
    // one at a time, taken with a lock: two clocks can never run the same connection together
    const c = await asSystem((d) => d.one<{ id: string; agency_id: string; due: boolean }>(`update travel.connectors x set last_run_at = case when y.due then now() else x.last_run_at end, last_push_at = now() from (
      select c.id, (c.last_run_at is null or c.last_run_at < now() - make_interval(mins => greatest(5, c.every_minutes))) as due from travel.connectors c join travel.agencies a on a.id = c.agency_id and a.status not in ('closed')
       where c.active and c.kind <> 'paymob' and (c.last_run_at is null or c.last_run_at < now() - make_interval(mins => greatest(5, c.every_minutes))
             or (c.direction <> 'in' and coalesce(c.last_push_at, '-infinity') < now() - interval '1 minute' and exists (select 1 from travel.sync_queue q where q.connector_id = c.id and q.status = 'queued')))
       order by c.last_run_at nulls first limit 1 for update of c skip locked) y where x.id = y.id returning x.id, x.agency_id, y.due`));
    if (!c) break;
    const r = await runConnector(c.agency_id, c.id, until, c.due ? 'both' : 'out'); ran++; if (!r.ok) failed++;
  }
  return NextResponse.json({ ok: true, ran, failed });
}
