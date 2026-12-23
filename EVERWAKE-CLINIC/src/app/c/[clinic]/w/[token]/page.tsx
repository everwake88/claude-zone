import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { leaveWaitlist } from "@/app/c/[clinic]/actions";
import { ActionButton } from "@/components/booking/ActionButton";
import { Offers } from "@/components/booking/Offers";
import { KeepFresh } from "@/components/KeepFresh";
import { sendsForReal } from "@/lib/adapters/automation";
import { firstName } from "@/lib/arabic";
import { getWaitlistEntry, type Preference, type WaitlistEntry } from "@/lib/booking";
import { dateOf, dayMonth, formatTime, longDate, weekday } from "@/lib/time";

export const metadata: Metadata = { title: "قايمة الانتظار", robots: { index: false } };

const PARTS: Record<Preference, string> = { any: "أي وقت", morning: "الصبح", afternoon: "بعد الضهر", evening: "بالليل" };

function headline(e: WaitlistEntry): { title: string; detail: string } {
  const name = firstName(e.patient.name);
  switch (e.status) {
    case "waiting":
      if (e.offers.length > 0) return { title: `فضي ميعاد يا ${name}`, detail: `مع ${e.doctor.name}. أول واحد ياخده بيبقى بتاعه.` };
      return {
        title: `اسمك في القايمة يا ${name}`,
        detail: sendsForReal(e.clinic)
          ? "أول ما يفضى ميعاد يناسبك هنبعتلك على واتساب. أول واحد يرد بياخده."
          : "خلي اللينك ده معاك وبص عليه: لو فضي ميعاد يناسبك هيظهر هنا.",
      };
    case "booked": return { title: `بقى عندك ميعاد يا ${name}`, detail: "مبقتش محتاج القايمة." };
    case "cancelled": return { title: "خرجت من القايمة", detail: "مش هنبعتلك عن المواعيد دي تاني." };
    case "missed": return { title: "مفضيش ميعاد في الأيام دي", detail: "شوف يوم تاني، المواعيد بتتجدد كل يوم." };
  }
}

export default async function WaitingPage({ params }: PageProps<"/c/[clinic]/w/[token]">) {
  const { clinic: slug, token } = await params;
  const entry = await getWaitlistEntry(token);
  if (!entry || entry.clinic.slug !== slug) notFound();

  const { clinic, doctor, specialty, booking, status } = entry;
  const tz = clinic.timezone;
  const { title, detail } = headline(entry);
  const waiting = status === "waiting";
  const held = booking && `${longDate(dateOf(booking.starts_at, tz))}، ${formatTime(booking.starts_at, tz)}`;
  const leave = async () => { "use server"; return leaveWaitlist(slug, token); };

  return (
    <main className="mx-auto w-full max-w-lg px-5 pt-10">
      <KeepFresh seconds={30} />
      <h1 className="text-[30px] font-bold">{title}</h1>
      <p className="mt-1.5 text-muted">{detail}</p>

      {waiting && (
        <Offers clinic={slug} token={token} held={held} times={entry.offers.map((o) => {
          const day = dateOf(o.starts_at, tz);
          return { opening: o.opening, day: `${weekday(day)} ${dayMonth(day)}`, time: formatTime(o.starts_at, tz) };
        })} />
      )}

      {status !== "booked" && (
        <dl className="mt-6 space-y-3 rounded-panel bg-white p-5 [&_dd]:text-[18px] [&_dd]:font-semibold [&_dt]:text-[15px] [&_dt]:text-muted">
          <div><dt>الدكتور</dt><dd>{doctor.name}</dd></div>
          <div>
            <dt>الأيام</dt>
            <dd>{entry.from === entry.to ? longDate(entry.from) : `من ${longDate(entry.from)} لحد ${longDate(entry.to)}`}</dd>
          </div>
          <div><dt>الوقت</dt><dd>{PARTS[entry.preference]}</dd></div>
          {waiting && booking && (
            <div>
              <dt>ميعادك الحالي، محجوز زي ما هو</dt>
              <dd><Link href={`/c/${slug}/b/${booking.token}`} className="link">{held}</Link></dd>
            </div>
          )}
        </dl>
      )}

      <div className="mt-5 space-y-3">
        {status === "booked" && booking && <Link href={`/c/${slug}/b/${booking.token}`} className="btn btn-gold min-h-13 w-full">شوف ميعادك</Link>}
        {waiting ? (
          <>
            <Link href={`/c/${slug}/${specialty.slug}`} className="btn btn-plain min-h-13 w-full">شوف المواعيد الفاضية دلوقتي</Link>
            <ActionButton run={leave} busy="بنخرّجك…" className="btn btn-quiet w-full">اخرج من القايمة</ActionButton>
          </>
        ) : (status !== "booked" || !booking) && (
          <Link href={`/c/${slug}/${specialty.slug}`} className="btn btn-gold min-h-13 w-full">احجز ميعاد</Link>
        )}
      </div>
    </main>
  );
}
