import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { Awaiting } from "@/components/desk/Awaiting";
import { DayPicker } from "@/components/desk/DayPicker";
import { Ledger } from "@/components/desk/Ledger";
import { Live } from "@/components/desk/Live";
import { NewResults } from "@/components/visit/NewResults";
import { Unsaved } from "@/components/visit/Unsaved";
import { KeepFresh } from "@/components/KeepFresh";
import { sendsForReal } from "@/lib/adapters/automation";
import { count, toArabicDigits } from "@/lib/arabic";
import { loadAwaiting, loadDay, loadOff } from "@/lib/desk";
import { requireStaff } from "@/lib/session";
import { addDays, dateOf, isIsoDate, longDate } from "@/lib/time";
import { loadNewResults, loadUnsaved } from "@/lib/visit/load";

const BOOKINGS = ["حجز", "حجزين", "حجوزات"] as const;

export default async function AppointmentsPage({ searchParams }: PageProps<"/desk/appointments">) {
  const staff = await requireStaff("owner", "secretary", "doctor");
  const frontDesk = staff.role !== "doctor";
  const query = await searchParams;
  const today = dateOf(new Date(), staff.clinic.timezone);
  const day = isIsoDate(query.day) ? query.day : today;

  const [all, off, awaiting, unsaved, results] = await Promise.all([
    loadDay(staff, day), loadOff(staff, day), frontDesk ? loadAwaiting(staff) : null, frontDesk ? null : loadUnsaved(), frontDesk ? null : loadNewResults(),
  ]);
  const doctors = [...new Map(all.map((a) => [a.doctorId, a.doctor])).entries()];
  const doctor = doctors.some(([id]) => id === query.doctor) ? String(query.doctor) : null;
  const rows = doctor ? all.filter((a) => a.doctorId === doctor) : all;
  const live = all.filter((a) => a.status !== "cancelled");
  const waiting = live.filter((a) => a.status === "booked" && !a.away).length;
  const away = live.filter((a) => a.away).length;

  const href = (d: string, doc: string | null = null) =>
    `/desk/appointments?${new URLSearchParams({ day: d, ...(doc && { doctor: doc }) })}`;

  return (
    <>
      <Live clinicId={staff.clinic.id} tables={frontDesk ? ["appointments"] : ["appointments", "lab_orders", "lab_order_items"]} />
      <KeepFresh seconds={60} />

      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div>
          <h1 className="text-[26px] font-bold">
            {!frontDesk && "جدولك "}{day === today ? "النهارده، " : ""}{longDate(day)}
          </h1>
          <p className="text-muted">
            {live.length === 0
              ? "مفيش حجوزات في اليوم ده."
              : `${count(live.length, BOOKINGS)}${away ? `، ${toArabicDigits(away)} محتاج ميعاد تاني` : ""}${waiting ? `، ${toArabicDigits(waiting)} لسه مستني تأكيد` : away ? "" : "، كلهم متأكدين"}.`}
          </p>
          {off.text && <p className="font-semibold">{off.text}</p>}
          {frontDesk && (
            <p><Link href="/desk/appointments/days-off" className="link">أيام الإجازة</Link>
              {off.waiting > 0 && <span className="font-semibold text-caution">: {count(off.waiting, ["مريض", "مريضين", "مرضى"])} {off.waiting === 1 ? "محتاج" : "محتاجين"} ميعاد تاني</span>}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={href(addDays(day, -1))} aria-label="اليوم اللي قبله" className="btn btn-plain px-2.5"><ChevronRight aria-hidden size={20} /></Link>
          <DayPicker day={day} />
          <Link href={href(addDays(day, 1))} aria-label="اليوم اللي بعده" className="btn btn-plain px-2.5"><ChevronLeft aria-hidden size={20} /></Link>
          {day !== today && <Link href={href(today)} className="btn btn-plain">النهارده</Link>}
          {frontDesk && (
            <Link href={`/c/${staff.clinic.slug}?src=desk`} className="btn btn-gold">
              <Plus aria-hidden size={19} /> حجز جديد
            </Link>
          )}
        </div>
      </header>

      <div className={frontDesk || unsaved?.length || results?.length ? "mt-6 grid items-start gap-x-6 gap-y-8 xl:grid-cols-[1fr_340px]" : "mt-6 max-w-4xl"}>
        {awaiting && <Awaiting items={awaiting.items} total={awaiting.total} sendsItself={sendsForReal(staff.clinic)} today={today} />}

        <section aria-label="مواعيد اليوم" className={frontDesk ? "min-w-0 xl:col-start-1 xl:row-start-1" : "min-w-0"}>
          {doctors.length > 1 && (
            <nav aria-label="فلتر بالدكتور" className="mb-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
              {[[null, "كل الدكاترة"] as const, ...doctors].map(([id, name]) => {
                const on = id === doctor;
                const n = id ? live.filter((a) => a.doctorId === id).length : live.length;
                return (
                  <Link key={id ?? "all"} href={href(day, id)} scroll={false} aria-current={on || undefined}
                    className={`btn btn-sm shrink-0 ${on ? "bg-navy text-white" : "bg-white"}`}>
                    {name} <span className={on ? "text-on-navy" : "text-muted"}>{toArabicDigits(n)}</span>
                  </Link>
                );
              })}
            </nav>
          )}
          <Ledger rows={rows} frontDesk={frontDesk} showDoctor={frontDesk && !doctor} isToday={day === today} isFuture={day > today} closed={off.clinic} />
        </section>
        {unsaved && results && (unsaved.length > 0 || results.length > 0) && (
          // On a phone, what is new comes before the day's list.
          <div className="space-y-4 max-xl:order-first">
            <NewResults results={results} timezone={staff.clinic.timezone} />
            <Unsaved visits={unsaved} timezone={staff.clinic.timezone} />
          </div>
        )}
      </div>
    </>
  );
}
