import { NextResponse, type NextRequest } from 'next/server';
import { meOrNull } from '@/lib/auth';
import { phoneText } from '@/lib/format';
import { tripTitle, w } from '@/lib/words';

export async function GET(req: NextRequest) {
  const m = await meOrNull(); if (!m) return NextResponse.json([], { status: 401 });
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 80), only = req.nextUrl.searchParams.get('kind'); if (q.length < 2) return NextResponse.json([]);
  const { t, lang, can } = m;
  const rows = await m.db((d) => d.q<{ kind: string; id: string; title: string; sub: string; extra: string | null }>(
    `with n as (select travel.norm($1) as x, regexp_replace(travel.latin_digits($1), '\\D', '', 'g') as p, upper($1) as u)
     select * from (
       (select 'customer' as kind, c.id::text, coalesce(nullif(c.name, ''), c.phone) as title, coalesce(c.phone, c.email, '') as sub, c.lang as extra from travel.customers c, n where $2 and c.merged_into is null and (travel.norm(c.name) like '%' || n.x || '%' or (length(n.p) >= 4 and c.phone like '%' || ltrim(n.p, '0') || '%') or c.email ilike '%' || $1 || '%') order by c.last_seen_at desc nulls last limit 8)
       union all (select 'booking', b.id::text, b.number || ' · ' || c.name, b.title, b.status from travel.bookings b join travel.customers c on c.id = b.customer_id, n where $3 and $5 and (b.number like '%' || n.u || '%' or travel.norm(b.title || ' ' || c.name) like '%' || n.x || '%') order by b.created_at desc limit 6)
       union all (select 'offer', q.id::text, q.number || ' · ' || c.name, q.title, q.status from travel.quotes q join travel.customers c on c.id = q.customer_id, n where $4 and $5 and q.status <> 'replaced' and (q.number like '%' || n.u || '%' or travel.norm(q.title || ' ' || c.name) like '%' || n.x || '%') order by q.created_at desc limit 5)
       union all (select p.kind, p.id::text, case when $6 = 'ar' and p.name_ar <> '' then p.name_ar else p.name end, coalesce((select case when $6 = 'ar' and name_ar <> '' then name_ar else name end from travel.destinations where id = p.destination_id), ''), null from travel.products p, n where $7 and $5 and p.active and travel.norm(p.name || ' ' || p.name_ar) like '%' || n.x || '%' limit 6)
       union all (select 'package', p.id::text, case when $6 = 'ar' and p.name_ar <> '' then p.name_ar else p.name end, p.type, null from travel.packages p, n where $7 and $5 and p.status <> 'archived' and travel.norm(p.name || ' ' || p.name_ar) like '%' || n.x || '%' limit 4)
       union all (select 'supplier', s.id::text, s.name, s.kind, null from travel.suppliers s, n where $8 and $5 and travel.norm(s.name) like '%' || n.x || '%' limit 4)) z`,
    [q, can('customers') || can('sales') || can('inbox'), can('bookings'), can('sales'), only !== 'customers', lang, can('catalog'), can('suppliers')]));
  if (only === 'customers') return NextResponse.json(rows.map((r) => ({ id: r.id, title: r.title, sub: phoneText(r.sub), lang: r.extra })));
  const page: Record<string, string> = { customer: '/customers/', booking: '/bookings/', offer: '/offers/', hotel: '/hotels/', package: '/packages/', supplier: '/suppliers/', transfer: '/transport/', meal: '/dining/', activity: '/tours/' };
  const kinds: Record<string, string> = { customer: t('Customer', 'عميل'), booking: t('Booking', 'حجز'), offer: t('Offer', 'عرض'), supplier: t('Supplier', 'مورد') };
  return NextResponse.json(rows.map((r) => ({ href: `${page[r.kind] ?? '/extras/'}${r.id}`, kind: kinds[r.kind] ?? w('KIND', r.kind, t), title: r.title,
    sub: r.kind === 'customer' ? phoneText(r.sub) : r.kind === 'booking' ? `${tripTitle(r.sub, t, lang)} · ${w('BOOKING', r.extra, t)}` : r.kind === 'offer' ? `${tripTitle(r.sub, t, lang)} · ${w('QUOTE', r.extra, t)}` : r.kind === 'package' ? w('TRIP', r.sub, t) : r.kind === 'supplier' ? w('SUPPLIER', r.sub, t) : r.sub })));
}
