import { me } from '@/lib/auth';
import { aiOn } from '@/lib/ai';
import { PageHead } from '@/components/ui';
import { OfferBuilder, type Line, type Party } from '@/components/OfferBuilder';

type Any = Record<string, any>;
export const metadata = { title: 'Build an offer' };
export default async function Page({ searchParams }: { searchParams: Promise<{ lead?: string; customer?: string; from?: string; package?: string; departure?: string }> }) {
  const m = await me('sales'); const { t } = m; const sp = await searchParams;
  const { lead, cust, from, pack, cur, today } = await m.db(async (d) => {
    const from = sp.from ? await d.one<Any>(`select q.*, (select jsonb_agg(i order by i.position) from travel.quote_items i where i.quote_id = q.id) as items, (select coalesce(nullif(d.name, ''), '') from travel.quote_items i join travel.products p on p.id = i.product_id join travel.destinations d on d.id = p.destination_id where i.quote_id = q.id limit 1) as place from travel.quotes q where q.id = $1`, [sp.from]) : null;
    const lead = sp.lead ? await d.one<Any>('select * from travel.leads where id = $1', [sp.lead]) : null; const cid = from?.customer_id ?? lead?.customer_id ?? sp.customer ?? null;
    const pack = /^[0-9a-f-]{36}$/.test(sp.package ?? '') ? await d.one<Any>(`select p.id, p.name, p.name_ar, p.nights, p.summary_ar, p.itinerary, coalesce(g.name, '') as place, x.id as departure_id, x.start_date from travel.packages p left join travel.destinations g on g.id = p.destination_id left join lateral (select id, start_date from travel.departures y where y.package_id = p.id and y.status = 'open' and y.start_date >= travel.today(p.agency_id) and ($2::uuid is null or y.id = $2) order by y.start_date limit 1) x on true where p.id = $1`, [sp.package, /^[0-9a-f-]{36}$/.test(sp.departure ?? '') ? sp.departure : null]) : null; return { from, lead, pack, cust: cid ? await d.one<{ id: string; title: string; sub: string; lang: string }>(`select id, coalesce(nullif(name, ''), phone) as title, coalesce(phone, '') as sub, lang from travel.customers where id = $1`, [cid]) : null,
      cur: (await d.q<{ c: string }>(`select currency as c from travel.fx_rates union select $1 union select $2 order by 1`, [m.agency.base_currency, m.agency.quote_currency])).map((x) => x.c), today: await d.val<string>('select travel.today($1)', [m.agency.id]) };
  });
  const nights = (a?: string, b?: string) => (a && b ? Math.max(1, Math.round((Date.parse(b) - Date.parse(a)) / 864e5)) : null); const soon = new Date(`${today}T12:00:00Z`); soon.setUTCDate(soon.getUTCDate() + 30);
  const party: Party = { start: from?.start_date ?? pack?.start_date ?? lead?.start_date ?? soon.toISOString().slice(0, 10), nights: nights(from?.start_date, from?.end_date) ?? pack?.nights ?? lead?.nights ?? 5, adults: from?.adults ?? lead?.adults ?? 2, ages: from?.child_ages ?? lead?.child_ages ?? [], rooms: from?.rooms ?? lead?.rooms ?? null, currency: from?.currency ?? m.agency.quote_currency, destination: from?.place || pack?.place || lead?.destination || '', origin: lead?.origin || 'Cairo' };
  // an earlier offer becomes lines again, priced at today's rates
  const lines: Omit<Line, 'key'>[] = ((from?.items ?? []) as Any[]).map((i) => ({ optional: i.optional, got: { title: i.title, title_ar: i.title_ar, start_date: i.start_date, nights: i.nights }, spec: i.kind === 'package' ? { kind: 'package', package_id: i.package_id, start_date: i.start_date, departure_id: i.departure_id, sharing: i.priced?.sharing }
    : i.kind === 'hotel' && i.product_id ? { kind: 'hotel', product_id: i.product_id, room_type_id: i.room_type_id, meal_plan: i.meal_plan, check_in: i.start_date, nights: i.nights } : i.fare_id ? { kind: 'flight', fare_id: i.fare_id } : i.product_id ? { kind: i.kind, product_id: i.product_id, date: i.start_date }
    : { kind: 'custom', title: i.title, details: i.details, start_date: i.start_date, end_date: i.end_date, cost: i.cost, price: i.price } }));
  if (pack) lines.push({ optional: false, got: { title: pack.name, title_ar: pack.name_ar, nights: pack.nights }, spec: { kind: 'package', package_id: pack.id, start_date: party.start, departure_id: pack.departure_id } });
  return (<>
    <PageHead title={from ? t(`A new version of ${from.number}`, `نسخة جديدة من ${from.number}`) : t('Build an offer', 'تجهيز عرض')} sub={from ? t('Prices are read again from today’s rates. The old version is replaced when you save.', 'تُقرأ الأسعار من جديد بأسعار اليوم، وتُستبدل النسخة القديمة عند الحفظ.') : t('Prices and availability come from your catalog. The offer keeps them for the time you set in Settings.', 'الأسعار والتوافر من كتالوج وكالتك، ويحتفظ العرض بها للمدة المحددة في الإعدادات.')} />
    <OfferBuilder profit={m.can('profit')} minMargin={m.agency.min_margin_pct} ai={aiOn()} currencies={cur} start={{ party, lines, title: from?.title ?? (pack ? (cust?.lang === 'en' ? pack.name : pack.name_ar || pack.name) : ''), note: from?.note ?? '', lang: from?.lang ?? cust?.lang ?? 'ar', lead: from?.lead_id ?? lead?.id ?? null, replaces: from && from.status !== 'accepted' ? from.id : null, customer: cust, itinerary: from?.itinerary?.length ? from.itinerary : pack?.itinerary?.length ? pack.itinerary : null }} />
  </>);
}
