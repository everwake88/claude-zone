import type { Metadata } from "next";
import { BellRing, CalendarClock, CalendarPlus, MapPin, Phone } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { waitWithBooking } from "@/app/c/[clinic]/actions";
import { ActionButton } from "@/components/booking/ActionButton";
import { CancelBooking } from "@/components/booking/CancelBooking";
import { LivePlace } from "@/components/booking/LivePlace";
import { KeepFresh } from "@/components/KeepFresh";
import { sendsForReal } from "@/lib/adapters/automation";
import { firstName, priceText } from "@/lib/arabic";
import { getBooking, isOpen, type Booking } from "@/lib/booking";
import { dateOf, dayMonth, formatTime, weekday } from "@/lib/time";
import type { Place } from "@/lib/turn";

export const metadata: Metadata = { title: "حجزك", robots: { index: false } };

/** On the day, from two hours before, or from when they arrive: their place instead of a ticket. */
function livePlace({ turn, status, starts_at, upcoming }: Booking): (Place & { ahead: number }) | null {
  if (!turn || turn.ahead === null) return null;
  const soon = turn.running && Math.min(Date.parse(turn.at ?? starts_at), Date.parse(starts_at)) - Date.now() < 2 * 3_600_000;
  return soon || !upcoming || status === "arrived" ? { ...turn, ahead: turn.ahead } : null;
}

function headline(b: Booking, moved: boolean, live: boolean): { title: string; detail: string } {
  const name = firstName(b.patient.name);
  if (live) {
    return b.status === "arrived"
      ? { title: `نورت العيادة يا ${name}`, detail: "دورك قدامك هنا، والصفحة بتتحدث لوحدها." }
      : { title: `دورك النهارده يا ${name}`, detail: "الصفحة بتتحدث لوحدها، والوقت متوقع: لو الدور مشي أسرع هتشوفه هنا." };
  }
  if (b.turn && b.turn.ahead === null) {
    return { title: `ميعادك عدى يا ${name}`, detail: "لو جاي، بلّغ الاستقبال أول ما توصل وهندخلك في أقرب دور." };
  }
  if (b.away && isOpen(b)) {
    return { title: `بنعتذرلك يا ${name}`, detail: "الميعاد ده مش هنقدر نستقبلك فيه. اختار ميعاد تاني يناسبك، بياناتك موجودة." };
  }
  if (moved && isOpen(b)) return { title: `تمام يا ${name}، ميعادك اتنقل`, detail: "ده ميعادك الجديد، والقديم اتلغى." };
  switch (b.status) {
    case "booked":
      return b.upcoming
        ? {
            title: `تمام يا ${name}، حجزك وصل`,
            detail: sendsForReal(b.clinic)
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
  const query = await searchParams;
  const live = livePlace(booking);
  const { title, detail } = headline(booking, query.moved === "1", live !== null);
  const active = isOpen(booking);
  const away = active && booking.away;
  const crossed = status === "cancelled" || away ? "crossed !text-on-navy" : "";
  const isNew = query.new === "1" || query.moved === "1";
  const tellMe = async () => { "use server"; return waitWithBooking(slug, token); };

  return (
    <main className="mx-auto w-full max-w-lg px-5 pt-10">
      <KeepFresh seconds={live ? 20 : 60} />
      <h1 className="text-[30px] font-bold">{title}</h1>
      <p className="mt-1.5 text-muted">{detail}</p>

      <section aria-label="تفاصيل الحجز" className={`mt-6 rounded-panel bg-navy p-6 text-white ${isNew ? "deal" : ""}`}>
        <div className="flex items-baseline justify-between gap-3">
          <p className="text-[17px] font-semibold">{clinic.name}</p>
          {active && (
            <p className={`shrink-0 text-[15px] ${status === "confirmed" && !away ? "text-white" : "text-gold-bright"}`}>
              {away ? "محتاج ميعاد تاني" : status === "confirmed" ? "متأكد" : "مستني التأكيد"}
            </p>
          )}
        </div>
        {live ? <LivePlace place={live} timezone={clinic.timezone} /> : (
          <>
            <p className={`mt-7 text-[22px] leading-snug ${crossed}`}>{weekday(date)} {dayMonth(date)}</p>
            <p className={`text-[60px] leading-[1.25] font-bold ${crossed}`}>{formatTime(starts_at, clinic.timezone)}</p>
          </>
        )}
        <div className="mt-6 flex items-end justify-between gap-4 border-t border-navy-line pt-4">
          <div className="min-w-0">
            <p className="text-[19px] font-semibold">{doctor.name}</p>
            <p className="text-[15px] text-on-navy">{live ? `ميعادك ${formatTime(starts_at, clinic.timezone)}` : doctor.title}</p>
          </div>
          <p className="shrink-0 text-[15px] text-on-navy">{booking.type === "follow_up" ? "المتابعة" : "الكشف"} {priceText(booking.fee)}</p>
        </div>
        {clinic.address && (
          <p className="mt-3 flex items-start gap-1.5 text-[15px] text-on-navy">
            <MapPin aria-hidden size={17} className="mt-1 shrink-0" />
            {clinic.map_url ? <a href={clinic.map_url} className="underline underline-offset-4">{clinic.address}</a> : clinic.address}
          </p>
        )}
      </section>

      {away ? (
        <div className="mt-5 space-y-3">
          <Link href={`/c/${slug}/b/${token}/change`} prefetch={false} className="btn btn-gold min-h-13 w-full"><CalendarClock aria-hidden size={20} /> اختار ميعاد تاني</Link>
          {clinic.phone && <a href={`tel:${clinic.phone}`} className="btn btn-plain min-h-13 w-full"><Phone aria-hidden size={19} /> كلم العيادة</a>}
          <CancelBooking clinic={slug} token={token} away />
        </div>
      ) : active ? (
        <div className="mt-5 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <Link href={`/c/${slug}/b/${token}/change`} prefetch={false} className="btn btn-plain min-h-13 px-2">
              <CalendarClock aria-hidden size={20} /> غيّر الميعاد
            </Link>
            <a href={`/c/${slug}/b/${token}/calendar`} className="btn btn-plain min-h-13 px-2">
              <CalendarPlus aria-hidden size={20} /> ضيفه للتقويم
            </a>
          </div>
          {booking.waitlist ? (
            <p className="px-1 py-2 text-[16px]">
              اسمك في قايمة الانتظار لميعاد تاني. <Link href={`/c/${slug}/w/${booking.waitlist}`} className="link font-semibold">شوف القايمة</Link>
            </p>
          ) : date > booking.today && (
            <ActionButton run={tellMe} busy="بنضيفك للقايمة…" className="btn btn-plain min-h-13 w-full">
              <BellRing aria-hidden size={20} /> بلّغني لو فضي ميعاد أقرب
            </ActionButton>
          )}
          <CancelBooking clinic={slug} token={token} />
        </div>
      ) : booking.turn || status === "in_consultation" ? (
        <div className="mt-5 space-y-3">
          {clinic.phone && <a href={`tel:${clinic.phone}`} className="btn btn-plain min-h-13 w-full"><Phone aria-hidden size={19} /> كلم العيادة</a>}
          {booking.turn && !live && <Link href={`/c/${slug}/${specialty.slug}`} className="btn btn-plain min-h-13 w-full">مش هقدر آجي، عايز ميعاد تاني</Link>}
        </div>
      ) : (
        <Link href={`/c/${slug}/${specialty.slug}`} className="btn btn-gold mt-5 min-h-13 w-full">احجز ميعاد جديد</Link>
      )}
    </main>
  );
}
