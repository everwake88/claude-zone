import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BookingBar } from "@/components/booking/BookingBar";
import { BookingForm } from "@/components/booking/BookingForm";
import { toArabicDigits } from "@/lib/arabic";
import { bookingHref, getSlot, readSource } from "@/lib/booking";
import { getStaff } from "@/lib/session";
import { formatTime, longDate } from "@/lib/time";

export const metadata: Metadata = { title: "بيانات الحجز", robots: { index: false } };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export default async function BookPage({ params, searchParams }: PageProps<"/c/[clinic]/book">) {
  const { clinic: slug } = await params;
  const { doctor, at, src } = await searchParams;
  const source = readSource(src);
  if (typeof doctor !== "string" || !UUID.test(doctor) || typeof at !== "string" || Number.isNaN(Date.parse(at))) {
    redirect(bookingHref(slug, "", source));
  }
  const data = await getSlot(slug, doctor, new Date(at).toISOString());
  if (!data) notFound();

  const { clinic, today, specialty, date, slots } = data;
  const staff = source === "desk" ? await getStaff() : null;
  const forDesk = staff?.role === "owner" || staff?.role === "secretary";

  return (
    <>
      <BookingBar wide={false} clinic={clinic.name} backLabel="غيّر الميعاد"
        back={`${bookingHref(slug, `/${specialty.slug}`, source, { day: date })}#${doctor}`}>
        <p className="text-[16px] text-on-navy">{data.doctor.name}، {data.doctor.title}</p>
        <h1 className="mt-1 text-[28px] font-bold sm:text-[34px]">
          {date === today && "النهارده، "}{longDate(date)}، {formatTime(at, clinic.timezone)}
        </h1>
        <p className="mt-1 text-[16px]">سعر الكشف {toArabicDigits(data.doctor.fee)} جنيه، بيتدفع في العيادة.</p>
      </BookingBar>
      <main className="mx-auto w-full max-w-2xl px-5 pt-7">
        <BookingForm
          clinic={slug} doctor={doctor} at={new Date(at).toISOString()} request={randomUUID()} source={source} forDesk={forDesk}
          taken={!slots.some((s) => s.free && Date.parse(s.at) === Date.parse(at))}
          others={slots.filter((s) => s.free).map((s) => ({ at: s.at, label: formatTime(s.at, clinic.timezone) }))}
          otherDays={bookingHref(slug, `/${specialty.slug}`, source)}
        />
      </main>
    </>
  );
}
