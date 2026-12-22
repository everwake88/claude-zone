import type { Metadata } from "next";
import { CalendarPlus, MapPin } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CancelBooking } from "@/components/booking/CancelBooking";
import { KeepFresh } from "@/components/KeepFresh";
import { automation } from "@/lib/adapters/automation";
import { toArabicDigits } from "@/lib/arabic";
import { getBooking, type Booking } from "@/lib/booking";
import { dateOf, dayMonth, formatTime, weekday } from "@/lib/time";

export const metadata: Metadata = { title: "حجزك", robots: { index: false } };

function headline(b: Booking): { title: string; detail: string } {
  const name = b.patient.name.split(" ")[0];
  switch (b.status) {
    case "booked":
      return b.upcoming
        ? {
            title: `تمام يا ${name}، حجزك وصل`,
            detail: automation().live
              ? "بعتنالك التفاصيل على واتساب، والعيادة هتأكد معاك."
              : "العيادة هتأكد معاك. خلي اللينك ده معاك أو صوّر الشاشة.",
          }
        : { title: "الميعاد ده عدى", detail: "لو لسه محتاج الكشف، احجز ميعاد جديد." };
    case "confirmed":
      return b.upcoming
        ? { title: `ميعادك متأكد يا ${name}`, detail: "مستنيينك. هات معاك أي تحاليل أو أشعة قديمة." }
        : { title: "الميعاد ده عدى", detail: "لو لسه محتاج الكشف، احجز ميعاد جديد." };
    case "cancelled":
      return { title: "الحجز ده اتلغى", detail: "تقدر تحجز ميعاد تاني في أي وقت." };
    case "no_show":
      return { title: "الميعاد ده فاتك", detail: "ولا يهمك، احجز ميعاد جديد." };
    default:
      return { title: `نورت العيادة يا ${name}`, detail: "ألف سلامة عليك." };
  }
}

export default async function BookingPage({ params, searchParams }: PageProps<"/c/[clinic]/b/[token]">) {
  const { clinic: slug, token } = await params;
  const booking = await getBooking(token);
  if (!booking || booking.clinic.slug !== slug) notFound();

  const { clinic, doctor, specialty, starts_at, status } = booking;
  const date = dateOf(starts_at, clinic.timezone);
  const { title, detail } = headline(booking);
  const active = booking.upcoming && (status === "booked" || status === "confirmed");
  const crossed = status === "cancelled" ? "crossed !text-on-navy" : "";
  const isNew = (await searchParams).new === "1";

  return (
    <main className="mx-auto w-full max-w-lg px-5 pt-10">
      <KeepFresh seconds={60} />
      <h1 className="text-[30px] font-bold">{title}</h1>
      <p className="mt-1.5 text-muted">{detail}</p>

      <section aria-label="تفاصيل الحجز" className={`mt-6 rounded-panel bg-navy p-6 text-white ${isNew ? "deal" : ""}`}>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[17px] font-semibold">{clinic.name}</p>
          {active && (
            <p className={`shrink-0 text-[15px] ${status === "confirmed" ? "text-white" : "text-gold-bright"}`}>
              {status === "confirmed" ? "متأكد" : "مستني التأكيد"}
            </p>
          )}
        </div>
        <p className={`mt-7 text-[22px] leading-snug ${crossed}`}>{weekday(date)} {dayMonth(date)}</p>
        <p className={`text-[60px] leading-[1.25] font-bold ${crossed}`}>{formatTime(starts_at, clinic.timezone)}</p>
        <div className="mt-6 flex items-end justify-between gap-4 border-t border-navy-line pt-4">
          <div className="min-w-0">
            <p className="text-[19px] font-semibold">{doctor.name}</p>
            <p className="text-[15px] text-on-navy">{doctor.title}</p>
          </div>
          <p className="shrink-0 text-[15px] text-on-navy">الكشف {toArabicDigits(booking.fee)} جنيه</p>
        </div>
        {clinic.address && (
          <p className="mt-3 flex items-start gap-1.5 text-[15px] text-on-navy">
            <MapPin aria-hidden size={17} className="mt-1 shrink-0" />
            {clinic.map_url ? <a href={clinic.map_url} className="underline underline-offset-4">{clinic.address}</a> : clinic.address}
          </p>
        )}
      </section>

      {active ? (
        <div className="mt-5 space-y-3">
          <a href={`/c/${slug}/b/${token}/calendar`} className="btn btn-plain min-h-13 w-full">
            <CalendarPlus aria-hidden size={20} /> ضيفه لتقويم الموبايل
          </a>
          <CancelBooking clinic={slug} token={token} />
        </div>
      ) : (
        <Link href={`/c/${slug}/${specialty.slug}`} className="btn btn-gold mt-5 min-h-13 w-full">احجز ميعاد جديد</Link>
      )}
    </main>
  );
}
