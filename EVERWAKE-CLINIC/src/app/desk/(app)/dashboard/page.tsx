import Link from "next/link";
import { DayBars } from "@/components/desk/DayBars";
import { Live } from "@/components/desk/Live";
import { SOURCES } from "@/components/desk/words";
import { KeepFresh } from "@/components/KeepFresh";
import { count } from "@/lib/arabic";
import { drop, growth, howLong, missedShare, percent, PERIODS, rangeText, thousands, type Change, type Numbers } from "@/lib/numbers";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";
import { longDate } from "@/lib/time";

const BOOKINGS = ["حجز", "حجزين", "حجوزات"] as const;

export default async function DashboardPage({ searchParams }: PageProps<"/desk/dashboard">) {
  const staff = await requireStaff("owner");
  const { days } = await searchParams;
  const period = PERIODS.find((p) => String(p.days) === days) ?? PERIODS[1];
  const { data, error } = await (await staffClient()).rpc("owner_dashboard", { p_days: period.days });
  if (error || !data) throw new Error(`dashboard: ${error?.message ?? "no numbers"}`);
  const n = data as Numbers;
  const { now, before } = n;

  const missed = missedShare(now), missedBefore = before && missedShare(before);
  const income = now.consultations + now.lab;
  const slow = before?.lab_minutes ?? null;
  const known = now.came + now.missed;
  const most = Math.max(1, ...n.doctors.map((d) => d.bookings)), mostSource = Math.max(1, ...n.sources.map((s) => s.bookings));

  // A clinic's first day: nothing to count yet, only where to begin.
  if (n.doctors.length === 0 && now.bookings === 0) {
    return (
      <div className="max-w-6xl">
        <h1 className="text-[26px] font-bold">أرقام العيادة</h1>
        <section aria-labelledby="start" className="mt-5 max-w-2xl rounded-panel bg-white p-5">
          <h2 id="start" className="text-[18px] font-bold">ابدأ من بيانات العيادة</h2>
          <p className="mt-1 max-w-prose">الدكاترة ومواعيدهم والأسعار في ملف Excel واحد. أول ما ترفعه الحجز يفتح للمرضى، والأرقام هتبدأ تظهر هنا.</p>
          <Link href="/desk/settings/clinic" className="btn btn-gold mt-4">بيانات العيادة</Link>
        </section>
      </div>
    );
  }

  return (
    <div className="max-w-6xl">
      <Live clinicId={staff.clinic.id} tables={["appointments", "lab_orders"]} />
      <KeepFresh seconds={120} />
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-[26px] font-bold">أرقام العيادة</h1>
          <p className="text-muted">{n.days === 1 ? longDate(n.to) : rangeText(n.from, n.to)}</p>
        </div>
        <nav aria-label="الفترة" className="flex gap-2 max-sm:w-full">
          {PERIODS.map((p) => (
            <Link key={p.days} href={`/desk/dashboard?days=${p.days}`} scroll={false} aria-current={p === period || undefined}
              className={`btn btn-sm min-h-11 max-sm:flex-1 sm:min-h-10 ${p === period ? "bg-navy text-white" : "bg-white"}`}>{p.label}</Link>
          ))}
        </nav>
      </header>

      <dl className="mt-5 grid gap-px grid-cols-2 overflow-hidden rounded-panel bg-line xl:grid-cols-4">
        <Stat label="الحجوزات" value={thousands(now.bookings)} change={before && growth(now.bookings, before.bookings, period.before)}
          note={now.cancelled ? `غير اللي اتلغى: ${thousands(now.cancelled)}` : "مفيش حجز اتلغى"} />
        <Stat label="حجزوا ومجوش" value={missed === null ? null : percent(missed)}
          change={drop(missed, missedBefore, missedBefore === null ? null : percent(missedBefore), period.before, 1)}
          note={missed === null ? "لسه مفيش مواعيد عدت" : `${thousands(now.missed)} من ${thousands(known)} ميعادهم عدى`} />
        <Stat label="الدخل" value={thousands(income)} unit="جنيه" change={before && growth(income, before.consultations + before.lab, period.before)}
          note={`كشوفات ${thousands(now.consultations)}، ومعمل ${thousands(now.lab)}`} />
        <Stat label="وقت نتيجة المعمل" value={now.lab_minutes === null ? null : howLong(now.lab_minutes)}
          change={drop(now.lab_minutes, slow, slow === null ? null : howLong(slow), period.before, 30)}
          note={now.results ? `في المتوسط من العينة للنتيجة. ${now.lab_late ? `${thousands(now.results - now.lab_late)} من ${thousands(now.results)} في ميعادها` : "كلها في ميعادها"}` : "مفيش نتايج طلعت في الفترة دي"} />
      </dl>

      {now.unmarked > 0 && (
        <p className="mt-3 rounded-control bg-caution-wash px-4 py-2.5 text-caution">
          {now.unmarked === 1 ? "فيه حجز عدى يومه ومحدش علّم المريض جه ولا لأ، فمش محسوب" : `فيه ${count(now.unmarked, BOOKINGS)} عدى يومهم ومحدش علّم المريض جه ولا لأ، فمش محسوبين`} في النسبة ولا في الدخل.{" "}
          <Link href={`/desk/appointments?day=${now.unmarked_day}`} className="font-semibold underline underline-offset-4">افتح {longDate(now.unmarked_day!)}</Link>
        </p>
      )}

      <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-4">
          {n.daily && <DayBars days={n.daily} today={n.to} />}
          <section aria-labelledby="doctors" className="rounded-panel bg-white pt-5 pb-1">
            <h2 id="doctors" className="px-5 text-[18px] font-bold">كل دكتور</h2>
            <table className="mt-2 w-full tabular-nums">
              <thead className="text-[14px] text-muted">
                <tr>
                  <th scope="col" className="py-1.5 ps-5 text-start font-normal">الدكتور</th>
                  <th scope="col" className="w-1/3 px-2 py-1.5 text-start font-normal max-sm:w-auto max-sm:text-end">الحجوزات</th>
                  <th scope="col" className="px-2 py-1.5 text-end font-normal max-sm:hidden">جم</th>
                  <th scope="col" className="px-2 py-1.5 text-end font-normal">مجوش</th>
                  <th scope="col" className="py-1.5 ps-2 pe-5 text-end font-normal">الدخل<span className="max-sm:hidden"> بالجنيه</span></th>
                </tr>
              </thead>
              <tbody>
                {n.doctors.map((d) => {
                  const share = missedShare(d);
                  return (
                    <tr key={d.id} className="border-t border-line">
                      <th scope="row" className="py-2.5 ps-5 pe-2 text-start leading-snug font-semibold">{d.name}<span className="block text-[14px] font-normal text-muted">{d.specialty}</span></th>
                      <td className="px-2 py-2.5 max-sm:text-end">
                        <span className="flex items-center gap-2.5 max-sm:justify-end">
                          <span aria-hidden className="h-2.5 rounded-e-[4px] bg-data max-sm:hidden" style={{ width: `${(d.bookings / most) * 78}%` }} />
                          {thousands(d.bookings)}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-end max-sm:hidden">{thousands(d.came)}</td>
                      <td className="px-2 py-2.5 text-end whitespace-nowrap">
                        {thousands(d.missed)}
                      {share !== null && d.missed > 0 && <span className="block text-[14px] leading-snug text-muted">{percent(share)}</span>}
                      </td>
                      <td className="py-2.5 ps-2 pe-5 text-end">{thousands(d.revenue)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </div>
        <section aria-labelledby="sources" className="rounded-panel bg-white p-5">
          <h2 id="sources" className="text-[18px] font-bold">الحجز جه منين</h2>
          {n.sources.length === 0 ? <p className="mt-2 text-muted">مفيش حجوزات في الفترة دي.</p> : (
            <ul className="mt-3 space-y-3">
              {n.sources.map((s) => (
                <li key={s.source}>
                  <p className="flex justify-between gap-3 leading-snug">
                    <span>{SOURCES[s.source]}</span>
                    <span className="font-semibold">{thousands(s.bookings)}<span className="ms-2 inline-block w-10 text-end text-[14px] font-normal text-muted">{percent(Math.round((s.bookings / now.bookings) * 100))}</span></span>
                  </p>
                  <span aria-hidden className="mt-1 block h-2 rounded-e-[4px] bg-data" style={{ width: `${(s.bookings / mostSource) * 100}%` }} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <p className="mt-4 max-w-prose text-[15px] text-muted">
        الدخل محسوب من أسعار الكشوفات اللي اتعملت والتحاليل اللي نتيجتها طلعت، مش من الخزنة.
        {n.samples && " والأرقام دي فيها مرضى تجريبيين."}
      </p>
    </div>
  );
}

function Stat({ label, value, unit, change, note }: { label: string; value: string | null; unit?: string; change: Change | null; note: string }) {
  return (
    <div className="bg-white px-4 py-3.5 sm:px-5 sm:py-4">
      <dt className="text-muted">{label}</dt>
      <dd>
        <p className="text-[22px] leading-tight font-bold sm:text-[30px]">{value ?? <span aria-label="لسه مفيش">—</span>}{unit && <span className="ms-1.5 text-[15px] font-semibold sm:text-[17px]">{unit}</span>}</p>
        {change && <p className={`mt-0.5 text-[15px] leading-snug font-semibold ${change.look}`}>{change.text}</p>}
        <p className="mt-1 text-[14px] leading-snug text-muted sm:text-[15px]">{note}</p>
      </dd>
    </div>
  );
}
