import 'server-only';
import type { Db } from './db';
import type { Part } from '@/components/packages/types';
/** writes the parts of a package in order; a hotel, room or service that belongs to another agency is refused by the row rules */
export async function writeParts(d: Db, agency: string, pid: string, parts: Part[], nights: number) {
  await d.q('delete from travel.package_components where package_id = $1', [pid]); let n = 0;
  for (const c of parts.slice(0, 60)) {
    if (c.kind !== 'flight' && !(await d.one('select 1 from travel.products where id = $1 and kind = $2', [c.product_id, c.kind]))) continue; const day = Math.max(0, Math.min(nights, Math.round(c.day_offset) || 0));
    await d.q('insert into travel.package_components (agency_id, package_id, position, kind, product_id, room_type_id, meal_plan, origin, destination, day_offset, nights, optional, label) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)', [agency, pid, n++, c.kind, c.product_id ?? null, c.room_type_id ?? null, c.meal_plan || null, c.origin?.toUpperCase() || null, c.destination?.toUpperCase() || null, day, c.kind === 'hotel' ? Math.max(1, Math.min(nights - day || 1, c.nights ?? nights)) : c.nights ?? null, !!c.optional, (c.label ?? '').slice(0, 160)]);
  }
}
