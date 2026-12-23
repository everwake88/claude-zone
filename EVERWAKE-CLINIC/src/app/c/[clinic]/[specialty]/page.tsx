import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Avatar } from "@/components/Avatar";
import { BookingBar } from "@/components/booking/BookingBar";
import { DayStrip } from "@/components/booking/DayStrip";
import { KeepFresh } from "@/components/KeepFresh";
import { count, toArabicDigits } from "@/lib/arabic";
import { bookingHref, getBookingToMove, getDay, readSource, type ClinicDay } from "@/lib/booking";
import { dateOf, dayMonth, formatTime, isIsoDate, longDate, partOfDay, relativeDay, weekday } from "@/lib/time";

type Props = PageProps<"/c/[clinic]/[specialty]">;

async function load({ params, searchParams }: Props) {
  const { clinic, specialty } = await params;
  const { day } = await searchParams;
  return getDay(clinic, specialty, isIsoDate(day) ? day : null);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  return { title: (await load(props))?.specialty.name };
}

export default async function DayPage(props: Props) {
  const data = await load(props);
  if (!data) notFound();
  const { clinic, specialty, today, date, days, doctors } = data;
  const query = await props.searchParams;
  const source = readSource(query.src);
  // Changing a time: the same page, with the booking they already have in hand.
  const held = await getBookingToMove(query.change, clinic.slug);
  const moving = held?.specialty.slug === specialty.slug ? held : null;
  const change = String(query.change);
  const link: Linker = (path, extra) => bookingHref(clinic.slug, path, source, moving ? { ...extra, change } : extra);
  const free = days.find((d) => d.date === date)?.free ?? 0;

  // Their own doctor first, then whoever is in on this day; the clinic's own order otherwise.
  const rank = (d: ClinicDay["doctors"][number]) => (d.id === moving?.doctor.id ? 2 : d.slots.length > 0 ? 1 : 0);
  const ordered = [...doctors].sort((a, b) => rank(b) - rank(a));

  return (
    <>
      <KeepFresh seconds={45} />
      {moving ? (
        <BookingBar back={source === "desk" ? `/desk/appointments?day=${dateOf(moving.starts_at, clinic.timezone)}` : `/c/${clinic.slug}/b/${change}`}
          backLabel={source === "desk" ? "سيب الميعاد زي ما هو" : "سيب ميعادي زي ما هو"} clinic={clinic.name}>
          <h1 className="text-[28px] font-bold sm:text-[34px]">اختار الميعاد الجديد</h1>
          <p className="mt-1 text-[16px]">
            {source === "desk" ? `${moving.patient.name}: ` : "ميعادك دلوقتي "}
            {longDate(dateOf(moving.starts_at, clinic.timezone))}، {formatTime(moving.starts_at, clinic.timezone)} مع {moving.doctor.name}.
          </p>
        </BookingBar>
      ) : (
        <BookingBar back={bookingHref(clinic.slug, "", source)} backLabel="كل التخصصات" clinic={clinic.name}>
          <h1 className="text-[28px] font-bold sm:text-[34px]">{specialty.name}</h1>
        </BookingBar>
      )}

      <DayStrip
        selected={date}
        days={days.map((d) => ({
          date: d.date,
          href: link(`/${specialty.slug}`, { day: d.date }),
          name: d.date === today ? "النهارده" : weekday(d.date),
          number: dayMonth(d.date),
          note: d.total === 0 ? "إجازة" : d.free === 0 ? "كامل" : `${toArabicDigits(d.free)} فاضي`,
          open: d.total > 0,
        }))}
      />

      <main className="mx-auto w-full max-w-4xl px-5 pt-6">
        <h2 className="text-[20px] font-bold">
          {date === today ? `النهارده، ${longDate(date)}` : longDate(date)}
        </h2>
        <p className="mt-1 text-[16px] text-muted">
          {free > 0
            ? <>دوس على الميعاد اللي يناسبك. <span className="crossed">المشطوب</span> محجوز.</>
            : "مفيش مواعيد فاضية في اليوم ده. اختار يوم تاني من فوق، أو ادخل قايمة الانتظار."}
        </p>
        <div className="mt-5 space-y-4">
          {ordered.map((d) => <Doctor key={d.id} data={data} doctor={d} link={link} />)}
        </div>
      </main>
    </>
  );
}

type Linker = (path: string, query: Record<string, string>) => string;

function Doctor({ data, doctor, link }: { data: ClinicDay; doctor: ClinicDay["doctors"][number]; link: Linker }) {
  const { clinic, specialty, today, date } = data;
  const tz = clinic.timezone;
  const parts = Map.groupBy(doctor.slots, (s) => partOfDay(s.at, tz));
  const free = doctor.slots.filter((s) => s.free).length;
  const nextDay = doctor.next_free ? dateOf(doctor.next_free, tz) : null;

  return (
    <section id={doctor.id} aria-labelledby={`n-${doctor.id}`} className="scroll-mt-36 rounded-panel bg-white p-4 sm:p-6">
      <div className="flex items-start gap-3.5">
        <Avatar name={doctor.name} photo={doctor.photo_url} size={60} />
        <div className="min-w-0 flex-1">
          <h3 id={`n-${doctor.id}`} className="text-[20px] font-bold">{doctor.name}</h3>
          <p className="text-[16px] text-muted">{doctor.title}</p>
        </div>
        <p className="shrink-0 pt-0.5 text-end text-[15px] leading-snug">
          <span className="block text-muted">الكشف</span>
          <span className="font-semibold">{toArabicDigits(doctor.fee)} جنيه</span>
        </p>
      </div>
      {doctor.bio && <p className="mt-3 max-w-prose text-[16px]">{doctor.bio}</p>}

      {[...parts].map(([part, slots]) => (
        <div key={part} className="mt-5">
          <h4 className="text-[15px] font-semibold text-muted">{part}</h4>
          <ul className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(70px,1fr))] gap-2">
            {slots.map((s) => (
              <li key={s.at}>
                {s.free ? (
                  <Link prefetch={false} className="slot slot-free"
                    aria-label={`احجز ${formatTime(s.at, tz)} مع ${doctor.name}`}
                    href={link("/book", { doctor: doctor.id, at: s.at })}>
                    {formatTime(s.at, tz)}
                  </Link>
                ) : (
                  <span className="slot slot-taken">
                    {formatTime(s.at, tz)}<span className="sr-only"> محجوز</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}

      {free === 0 && (
        <p className="mt-4 text-[16px]">
          {doctor.slots.length > 0
            ? `${count(doctor.slots.length, ["ميعاد", "ميعادين", "مواعيد"])} في اليوم ده وكلهم اتحجزوا. `
            : `${doctor.name} مش موجود ${date === today ? "في باقي النهارده" : `يوم ${weekday(date)}`}. `}
          {doctor.next_free && nextDay && nextDay !== date ? (
            <Link className="link font-semibold"
              href={`${link(`/${specialty.slug}`, { day: nextDay })}#${doctor.id}`}>
              أقرب ميعاد {relativeDay(nextDay, today)} {formatTime(doctor.next_free, tz)}
            </Link>
          ) : "مفيش مواعيد فاضية قريب."}
        </p>
      )}
      {free === 0 && doctor.slots.length > 0 && (
        <Link className="btn btn-plain mt-4 w-full sm:w-auto" href={link("/waitlist", { doctor: doctor.id, day: date })}>
          ادخل قايمة الانتظار
        </Link>
      )}
    </section>
  );
}
