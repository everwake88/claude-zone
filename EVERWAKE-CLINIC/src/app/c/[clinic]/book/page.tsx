import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { bookFollowUp, moveBooking } from "@/app/c/[clinic]/actions";
import { BookingBar } from "@/components/booking/BookingBar";
import { BookingForm } from "@/components/booking/BookingForm";
import { ConfirmTime } from "@/components/booking/ConfirmTime";
import { bookingHref, getBookingToMove, getFollowUpInHand, getSlot, isUuid, priceOf, readSource } from "@/lib/booking";
import { getStaff } from "@/lib/session";
import { dateOf, formatTime, longDate } from "@/lib/time";

export const metadata: Metadata = { title: "بيانات الحجز", robots: { index: false } };

export default async function BookPage({ params, searchParams }: PageProps<"/c/[clinic]/book">) {
  const { clinic: slug } = await params;
  const { doctor, at, src, change, follow: asked } = await searchParams;
  const source = readSource(src);
  if (!isUuid(doctor) || typeof at !== "string" || Number.isNaN(Date.parse(at))) {
    redirect(bookingHref(slug, "", source));
  }
  const booking = await getBookingToMove(change, slug);
  const follow = booking ? null : await getFollowUpInHand(asked, slug);
  const data = await getSlot(slug, doctor, new Date(at).toISOString(), follow?.token);
  if (!data) notFound();

  const { clinic, today, specialty, date, slots } = data;
  const carry: Record<string, string> = booking ? { change: String(change) } : follow ? { follow: follow.token } : {};
  const taken = !slots.some((s) => s.free && Date.parse(s.at) === Date.parse(at));
  const others = slots.filter((s) => s.free).map((s) => ({ at: s.at, label: formatTime(s.at, clinic.timezone) }));
  const otherDays = bookingHref(slug, `/${specialty.slug}`, source, carry);
  const staff = source === "desk" ? await getStaff() : null;
  const forDesk = staff?.role === "owner" || staff?.role === "secretary";

  const price = priceOf(data.doctor, booking, follow);
  const when = `${date === today ? "النهارده، " : ""}${longDate(date)}`;
  const time = { at: new Date(at).toISOString(), firstLabel: formatTime(at, clinic.timezone), day: longDate(date), taken, others, otherDays };
  const move = async (to: string) => { "use server"; return moveBooking(slug, String(change), doctor, to, source); };
  const comeBack = async (to: string) => { "use server"; return bookFollowUp(slug, String(asked), doctor, to); };

  return (
    <>
      <BookingBar wide={false} clinic={clinic.name} backLabel="غيّر الميعاد"
        back={`${bookingHref(slug, `/${specialty.slug}`, source, { day: date, ...carry })}#${doctor}`}>
        <p className="text-[16px] text-on-navy">{data.doctor.name}، {data.doctor.title}</p>
        <h1 className="mt-1 text-[28px] font-bold sm:text-[34px]">
          {booking ? (forDesk ? `تنقل ميعاد ${booking.patient.name}؟` : "تنقل ميعادك؟") : follow ? "تأكد ميعاد المتابعة؟" : `${when}، ${time.firstLabel}`}
        </h1>
        <p className="mt-1 text-[16px]">{price.free ? `${price.what} ${price.text}.` : `سعر ${price.what} ${price.text}، بيتدفع في العيادة.`}</p>
      </BookingBar>
      <main className="mx-auto w-full max-w-2xl px-5 pt-7">
        {booking ? (
          <ConfirmTime
            {...time} run={move}
            from={{
              label: booking.away ? "بدل الميعاد ده" : forDesk ? "الميعاد دلوقتي" : "ميعادك دلوقتي",
              text: `${longDate(dateOf(booking.starts_at, clinic.timezone))}، ${formatTime(booking.starts_at, clinic.timezone)} مع ${booking.doctor.name}`,
            }}
            keep={forDesk
              ? { href: `/desk/appointments?day=${dateOf(booking.starts_at, clinic.timezone)}`, label: booking.away ? "ارجع للحجز" : "لا، سيب الميعاد القديم" }
              : { href: `/c/${slug}/b/${change}`, label: booking.away ? "ارجع لحجزي" : "لا، سيب ميعادي القديم" }}
            words={{
              time: "الميعاد الجديد", picked: "تمام، ده الميعاد الجديد", lost: booking.away ? "اختار ميعاد تاني من نفس اليوم." : "الميعاد القديم لسه زي ما هو. اختار ميعاد تاني من نفس اليوم.",
              next: "دوس «انقل الميعاد» عشان نثبته.", go: "انقل الميعاد", going: "بننقل الميعاد…",
            }}
          />
        ) : follow ? (
          <ConfirmTime
            {...time} run={comeBack}
            words={{
              time: "ميعاد المتابعة", picked: "تمام، ده ميعادك", lost: "اختار ميعاد تاني من نفس اليوم.",
              next: "دوس «أكّد الميعاد» عشان نثبته.", go: "أكّد الميعاد", going: "بنأكّد الميعاد…",
            }}
          />
        ) : (
          <BookingForm clinic={slug} doctor={doctor} at={time.at} request={randomUUID()} source={source} forDesk={forDesk}
            taken={taken} others={others} otherDays={otherDays} />
        )}
      </main>
    </>
  );
}
