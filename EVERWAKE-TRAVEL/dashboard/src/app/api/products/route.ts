import { NextResponse, type NextRequest } from 'next/server';
import { meOrNull } from '@/lib/auth';
// the package builder's picker: what is in the catalog, by name and place, with rooms and meal plans that have a price
export async function GET(req: NextRequest) {
  const m = await meOrNull(); if (!m || !m.can('catalog')) return NextResponse.json([], { status: 401 });
  const u = req.nextUrl.searchParams; const kinds = (u.get('kinds') ?? 'hotel').split(',').slice(0, 7), q = (u.get('q') ?? '').slice(0, 80), place = /^[0-9a-f-]{36}$/.test(u.get('d') ?? '') ? u.get('d') : null;
  return NextResponse.json(await m.db((d) => d.q(`select p.id, p.kind, p.name, p.name_ar, g.name as place, g.name_ar as place_ar, p.images[1] as image, exists (select 1 from travel.rate_plans r where r.product_id = p.id and r.active and r.valid_to >= travel.today(p.agency_id)) as priced,
      case when p.kind = 'hotel' then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'name_ar', x.name_ar, 'meals', (select coalesce(jsonb_agg(distinct r.meal_plan), '[]') from travel.rate_plans r where r.product_id = p.id and (r.room_type_id = x.id or r.room_type_id is null) and r.active and r.meal_plan is not null)) order by x.created_at, x.name), '[]') from travel.room_types x where x.product_id = p.id and x.active) end as rooms
      from travel.products p left join travel.destinations g on g.id = p.destination_id where p.active and p.kind = any ($1) and ($2 = '' or travel.norm(p.name || ' ' || p.name_ar || ' ' || coalesce(g.name, '') || ' ' || coalesce(g.name_ar, '')) like '%' || travel.norm($2) || '%')
     order by (p.destination_id is not distinct from $3::uuid or g.parent_id is not distinct from $3::uuid) desc, p.name limit 24`, [kinds, q, place])));
}
