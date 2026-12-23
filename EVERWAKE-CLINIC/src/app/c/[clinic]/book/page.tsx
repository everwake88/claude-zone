import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BookingBar } from "@/components/booking/BookingBar";
import { BookingForm } from "@/components/booking/BookingForm";
import { MoveBooking } from "@/components/booking/MoveBooking";
import { toArabicDigits } from "@/lib/arabic";
import { bookingHref, getBookingToMove, getSlot, isUuid, readSource } from "@/lib/booking";
import { getStaff } from "@/lib/session";
import { dateOf, formatTime, longDate } from "@/lib/time";

export const metadata: Metadata = { title: "بيانات الحجز", robots: { index: false } };

export default async function BookPage({ params, searchParams }: PageProps<"/c/[clinic]/book">) {
  const { clinic: slug } = await params;
  const { doctor, at, src, change } = await searchParams;
  const source = readSource(src);
  if (!isUuid(doctor) || typeof at !== "string" || Number.isNaN(Date.parse(at))) {
    redirect(bookingHref(slug, "", source));
  }
  const data = await getSlot(slug, doctor, new Date(at).toISOString());
  if (!data) notFound();

  const { clinic, today, specialty, date, slots } = data;
  const booking = await getBookingToMove(change, slug);
  const token = booking ? String(change) : null;
  const carry: Record<string, string> = token ? { change: token } : {};
  const taken = !slots.some((s) => s.free && Date.parse(s.at) === Date.parse(at));
  const others = slots.filter((s) => s.free).map((s) => ({ at: s.at, label: formatTime(s.at, clinic.timezone) }));
  const otherDays = bookingHref(slug, `/${specialty.slug}`, source, carry);
  const staff = source === "desk" ? await getStaff() : null;
  const forDesk = staff?.role === "owner" || staff?.role === "secretary";

  return (
    <>
      <BookingBar wide={false} clinic={clinic.name} backLabel="غيّر الميعاد"
        back={`${bookingHref(slug, `/${specialty.slug}`, source, { day: date, ...carry })}#${doctor}`}>
        <p className="text-[16px] text-on-navy">{data.doctor.name}، {data.doctor.title}</p>
        <h1 className="mt-1 text-[28px] font-bold sm:text-[34px]">
          {booking ? (forDesk ? `تنقل ميعاد ${booking.patient.name}؟` : "تنقل ميعادك؟") : `${date === today ? "النهارده، " : ""}${longDate(date)}، ${formatTime(at, clinic.timezone)}`}
        </h1>
        <p className="mt-1 text-[16px]">سعر الكشف {toArabicDigits(data.doctor.fee)} جنيه، بيتدفع في العيادة.</p>
      </BookingBar>
      <main className="mx-auto w-full max-w-2xl px-5 pt-7">
        {booking && token ? (
          <MoveBooking
            clinic={slug} token={token} doctor={doctor} at={new Date(at).toISOString()} source={source}
            firstLabel={formatTime(at, clinic.timezone)} day={longDate(date)}
            from={`${longDate(dateOf(booking.starts_at, clinic.timezone))}، ${formatTime(booking.starts_at, clinic.timezone)} مع ${booking.doctor.name}`}
            taken={taken} others={others} otherDays={otherDays} forDesk={forDesk}
            keep={forDesk ? `/desk/appointments?day=${dateOf(booking.starts_at, clinic.timezone)}` : `/c/${slug}/b/${token}`}
          />
        ) : (
          <BookingForm
            clinic={slug} doctor={doctor} at={new Date(at).toISOString()} request={randomUUID()} source={source} forDesk={forDesk}
            taken={taken} others={others} otherDays={otherDays}
          />
        )}
      </main>
    </>
  );
}
