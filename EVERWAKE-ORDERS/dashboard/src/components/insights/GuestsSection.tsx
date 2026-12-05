'use client';
import { Gift, MessageCircle, Settings2, Star, ThumbsUp, UsersRound } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { Funnel } from '@/components/charts';
import { ChangeLine, changeOf } from '@/components/insights/Kpi';
import { Card } from '@/components/ui';
import { cx } from '@/lib/format';
import { useLang } from '@/lib/i18n';
import { sb } from '@/lib/supabase/client';
import { useCached } from '@/lib/use-cached';

// What retention_stats() returns for a period
export interface GuestStats {
  ratings: {
    count: number; average: number | null; by_star: Record<string, number>; google_clicks: number; happy: number; low: number;
    by_branch: { branch_ar: string | null; branch_en: string | null; count: number; average: number }[];
    latest_low: { stars: number; comment: string | null; order_no: string; table: string | null; branch_ar: string | null; branch_en: string | null;
                  at: string; name: string | null; phone: string | null }[];
  };
  rewards: { claimed: number; given: number; by_source: Record<string, number>; redeemed: number; redeemed_of_claimed: number; revenue: number; open: number };
  followups: { sent: number; came_back: number; by_kind: Record<string, { sent: number; came_back: number }> };
  referrals: { friends: number; friends_ordered: number };
  opted_in: number; opted_out: number;
}

const KINDS = [['expiry', 'Their gift is running out'], ['birthday', 'Birthday gift'], ['winback', 'We miss you'], ['referral', 'Bring a friend']] as const;
const SOURCES: Record<string, string> = { welcome: 'Welcome gift', friend: 'From a friend', referral: 'For bringing a friend', birthday: 'Birthday', winback: 'We miss you', manual: 'Given by hand' };
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

// Analytics → the guests who ordered by QR: their ratings, the gifts and
// whether they were used, the WhatsApp follow-ups and who came back after them.
export function GuestsSection({ tenantId, span, vs, n, m, base, tz }: {
  tenantId: string; span: { from: number; to: number; prevFrom: number; prevTo: number }; vs: string;
  n: (v: number) => string; m: (v: number) => string; base: string; tz: string;
}) {
  const { t, lang } = useLang();
  const [allLow, setAllLow] = useState(false);
  const { data } = useCached(`guests:${tenantId}:${span.from}:${span.to}`, async () => {
    const call = (a: number, b: number) => sb().rpc('retention_stats', { p_tenant: tenantId, p_from: new Date(a).toISOString(), p_to: new Date(b).toISOString() });
    const [cur, prev] = await Promise.all([call(span.from, span.to), call(span.prevFrom, span.prevTo)]);
    return { cur: cur.error ? null : (cur.data as GuestStats), prev: (prev.data || null) as GuestStats | null, missing: !!cur.error };
  });
  if (!data) return null;

  const head = (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <h2 id="guests-h" className="text-lg font-semibold text-ink">{t('Guests coming back')}</h2>
      <Link href={`${base}/settings/guests`} className="flex items-center gap-1.5 text-sm text-gold-ink hover:underline">
        <Settings2 className="size-4" aria-hidden /> {t('Gifts, ratings and messages')}
      </Link>
    </div>
  );
  const { cur, prev } = data;
  if (!cur) {
    return <section aria-labelledby="guests-h" className="space-y-3">{head}<Card><p className="text-sm text-muted">{t('Run the latest database update to see this.')}</p></Card></section>;
  }
  const r = cur.ratings, g = cur.rewards, f = cur.followups, ref = cur.referrals;
  if (!r.count && !g.given && !f.sent && !ref.friends) {
    return (
      <section aria-labelledby="guests-h" className="space-y-3">
        {head}
        <Card>
          <p className="text-sm text-muted">{t('Nothing in this period yet. Ratings, gifts and follow-ups show here once guests order by QR.')}</p>
        </Card>
      </section>
    );
  }

  const avg = Number(r.average || 0), prevAvg = Number(prev?.ratings.average || 0);
  const avgDiff = prev?.ratings.count && r.count ? Math.round((avg - prevAvg) * 10) / 10 : null;
  const back = pct(f.came_back, f.sent), prevBack = prev?.followups.sent ? pct(prev.followups.came_back, prev.followups.sent) : null;
  const branchName = (b: { branch_ar: string | null; branch_en: string | null }) => (lang === 'en' && b.branch_en) || b.branch_ar || t('No branch');
  const when = (iso: string) => new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(iso));
  const stars = [5, 4, 3, 2, 1].map(s => ({ s, v: Number(r.by_star?.[s] || 0) }));
  const top = Math.max(...stars.map(x => x.v), 1);

  return (
    <section aria-labelledby="guests-h" className="space-y-4">
      {head}

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2" title={t('Ratings after the meal')}>
          {!r.count ? <p className="text-sm text-muted">{t('No ratings in this period yet.')}</p> : (
            <>
              <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <Stat icon={Star} label={t('Average rating')} value={<>{avg.toFixed(1)} <span className="text-sm font-medium text-muted">/ 5</span></>}
                  note={avgDiff === null ? t('{n} ratings', { n: n(r.count) })
                    : <span className={cx('font-semibold tabular-nums', avgDiff > 0 ? 'text-positive' : avgDiff < 0 ? 'text-critical' : 'text-muted')}>{avgDiff > 0 ? '+' : ''}{avgDiff.toFixed(1)} <span className="font-normal text-ink/70">{vs}</span></span>} />
                <Stat icon={ThumbsUp} label={t('Went on to Google')} value={n(r.google_clicks)}
                  note={t('of {n} happy guests', { n: n(r.happy) })} />
                <Stat icon={MessageCircle} label={t('Low ratings')} value={n(r.low)} className="col-span-2 sm:col-span-1"
                  note={t('{p}% of ratings — sent to you, not to Google', { p: pct(r.low, r.count) })} />
              </dl>
              <div className="grid gap-6 lg:grid-cols-2">
                <div>
                  <p className="mb-2 text-sm font-medium text-ink">{t('How many gave each')}</p>
                  <ul className="space-y-1.5">
                    {stars.map(x => (
                      <li key={x.s} className="flex items-center gap-2.5 text-sm" title={t('{n} ratings', { n: x.v })}>
                        <span className="flex w-8 shrink-0 items-center gap-0.5 tabular-nums text-ink" dir="ltr">{x.s}<Star className="size-3.5 fill-[#F2B01E] text-[#A86B00]" aria-hidden /></span>
                        <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-paper-sunk" dir="ltr">
                          <span className="block h-full rounded-full bg-gold-ink" style={{ width: `${x.v ? Math.max(2, (x.v / top) * 100) : 0}%` }} />
                        </span>
                        <span className="w-16 shrink-0 text-end tabular-nums"><b className="font-semibold text-ink">{n(x.v)}</b> <span className="text-xs text-muted">{pct(x.v, r.count)}%</span></span>
                      </li>
                    ))}
                  </ul>
                </div>
                {r.by_branch.length > 1 && (
                  <div>
                    <p className="mb-2 text-sm font-medium text-ink">{t('By branch')}</p>
                    <ul className="space-y-1.5">
                      {r.by_branch.map(b => (
                        <li key={branchName(b)} className="flex items-center gap-3 rounded-[var(--ui-radius-inner)] bg-paper/70 px-3 py-2 text-sm">
                          <span className="min-w-0 flex-1 truncate font-medium text-ink"><bdi>{branchName(b)}</bdi></span>
                          <span className="shrink-0 text-xs text-muted">{t('{n} ratings', { n: n(b.count) })}</span>
                          <span className="flex shrink-0 items-center gap-0.5 font-semibold tabular-nums text-ink" dir="ltr">{Number(b.average).toFixed(1)}<Star className="size-3.5 fill-[#F2B01E] text-[#A86B00]" aria-hidden /></span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </>
          )}
        </Card>

        <Card title={t('Latest low ratings')}>
          {!r.latest_low.length ? <p className="text-sm text-muted">{t('None in this period.')}</p> : (
            <ul className="-my-1 divide-y divide-hairline/70">
              {(allLow ? r.latest_low : r.latest_low.slice(0, 4)).map((x, i) => (
                <li key={i} className="py-3">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <span className="flex items-center gap-0.5 font-semibold tabular-nums text-ink" dir="ltr">{x.stars}<Star className="size-3.5 fill-[#F2B01E] text-[#A86B00]" aria-hidden /></span>
                    <span className="font-medium text-ink"><bdi>{x.name || t('A guest')}</bdi></span>
                    <span className="text-xs text-muted">#{x.order_no}{x.table ? ` · ${t('Table {n}', { n: x.table })}` : ''}{x.branch_ar ? ` · ${branchName(x)}` : ''}</span>
                  </p>
                  {x.comment ? <p className="mt-1 text-sm leading-relaxed text-ink/85" dir="auto">{x.comment}</p>
                    : <p className="mt-1 text-sm text-muted">{t('No comment')}</p>}
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-muted">
                    <span>{when(x.at)}</span>
                    {x.phone && <Link href={`${base}/customers?q=${encodeURIComponent(x.phone)}`} className="text-gold-ink hover:underline"><bdi dir="ltr">{x.phone}</bdi></Link>}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {r.latest_low.length > 4 && (
            <button type="button" onClick={() => setAllLow(!allLow)} aria-expanded={allLow}
              className="mt-2 text-sm font-medium text-gold-ink hover:underline">
              {allLow ? t('Show fewer') : t('Show all {n}', { n: r.latest_low.length })}
            </button>
          )}
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card title={<span className="flex items-center gap-2"><Gift className="size-4 text-gold-ink" aria-hidden />{t('Gifts')}</span>}>
          {!g.given ? <p className="text-sm text-muted">{t('No gifts given in this period.')}</p> : (
            <Funnel format={n} steps={[
              { label: t('Gifts given'), value: g.given,
                note: Object.entries(g.by_source).map(([k, v]) => `${t(SOURCES[k] || k)} ${n(v)}`).join(' · ') },
              { label: t('Used on an order'), value: g.redeemed_of_claimed }
            ]} />
          )}
          <dl className="mt-4 grid grid-cols-2 gap-3">
            <Stat label={t('Sales from gift orders')} value={m(Number(g.revenue))}
              note={<ChangeLine change={{ value: changeOf(Number(g.revenue), Number(prev?.rewards.revenue || 0)), baseline: vs,
                fresh: !(Number(prev?.rewards.revenue || 0) > 0) && Number(g.revenue) > 0 }} fallback={t('{n} orders', { n: n(g.redeemed) })} />} />
            <Stat label={t('Not used yet')} value={n(g.open)} note={t('still valid today')} />
          </dl>
        </Card>

        <Card title={<span className="flex items-center gap-2"><MessageCircle className="size-4 text-gold-ink" aria-hidden />{t('WhatsApp follow-ups')}</span>}>
          {!f.sent ? <p className="text-sm text-muted">{t('No follow-ups sent in this period.')}</p> : (
            <>
              <dl className="mb-4 grid grid-cols-2 gap-3">
                <Stat label={t('Sent')} value={n(f.sent)} />
                <Stat label={t('Ordered within 14 days')} value={`${back}%`}
                  note={<ChangeLine change={{ value: prevBack === null ? null : back - prevBack, unit: 'pts', baseline: vs }} fallback={t('{n} guests', { n: n(f.came_back) })} />} />
              </dl>
              <table className="w-full text-sm">
                <thead className="sr-only"><tr><th>{t('Message')}</th><th>{t('Sent')}</th><th>{t('Came back')}</th></tr></thead>
                <tbody className="divide-y divide-hairline/70">
                  {KINDS.filter(([k]) => f.by_kind[k]).map(([k, label]) => (
                    <tr key={k}>
                      <td className="py-2 text-ink">{t(label)}</td>
                      <td className="py-2 text-end tabular-nums text-muted">{n(f.by_kind[k].sent)}</td>
                      <td className="w-20 py-2 text-end font-semibold tabular-nums text-ink">{pct(f.by_kind[k].came_back, f.by_kind[k].sent)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <p className="mt-4 text-xs text-muted">{t('{a} guests get offers on WhatsApp · {b} said STOP', { a: n(cur.opted_in), b: n(cur.opted_out) })}</p>
        </Card>

        <Card title={<span className="flex items-center gap-2"><UsersRound className="size-4 text-gold-ink" aria-hidden />{t('Bring a friend')}</span>}>
          {!ref.friends ? <p className="text-sm text-muted">{t('No friends came from a guest’s link in this period.')}</p> : (
            <Funnel format={n} steps={[
              { label: t('Friends who took the gift'), value: ref.friends },
              { label: t('Friends who ordered'), value: ref.friends_ordered, note: t('Each one gave the guest who sent the link a gift too.') }
            ]} />
          )}
        </Card>
      </div>
    </section>
  );
}

function Stat({ icon: Icon, label, value, note, className }: {
  icon?: typeof Star; label: string; value: React.ReactNode; note?: React.ReactNode; className?: string;
}) {
  return (
    <div className={cx('rounded-[var(--ui-radius-inner)] bg-paper/70 p-3', className)}>
      <dt className="flex items-center gap-1.5 text-xs text-muted">{Icon && <Icon className="size-3.5" aria-hidden />}{label}</dt>
      <dd className="mt-1 text-xl font-bold tabular-nums text-ink">{value}</dd>
      {note && (typeof note === 'string' ? <p className="text-xs text-ink/70">{note}</p> : <div className="text-xs">{note}</div>)}
    </div>
  );
}
