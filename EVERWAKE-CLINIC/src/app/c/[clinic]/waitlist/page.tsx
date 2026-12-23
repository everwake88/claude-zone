import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BookingBar } from "@/components/booking/BookingBar";
import { WaitForm } from "@/components/booking/WaitForm";
import { sendsForReal } from "@/lib/adapters/automation";
import { bookingHref, getBookingToMove, getDoctorDay, readSource } from "@/lib/booking";
import { getStaff } from "@/lib/session";
import { addDays, isIsoDate, longDate, relativeDay } from "@/lib/time";

export const metadata: Metadata = { title: "قايمة الانتظار", robots: { index: false } };

export default async function WaitlistPage({ params, searchParams }: PageProps<"/c/[clinic]/waitlist">) {
  const { clinic: slug } = await params;
  const { doctor: id, day, src, change } = await searchParams;
  const source = readSource(src);
  const found = typeof id === "string" && isIsoDate(day) ? await getDoctorDay(slug, id, day) : null;
  if (!found) redirect(bookingHref(slug, "", source));
  const { clinic, today, last, date, specialty, doctor } = found;

  const held = await getBookingToMove(change, slug);
  const booking = held?.specialty.slug === specialty.slug ? String(change) : null;
  const staff = source === "desk" ? await getStaff() : null;
  const forDesk = staff?.role === "owner" || staff?.role === "secretary";
  const dayPage = `${bookingHref(slug, `/${specialty.slug}`, source, { day: date, ...(booking && { change: booking }) })}#${doctor.id}`;

  const near = relativeDay(date, today);
  const until = [date, [addDays(today, 7), last].sort()[0]!].sort()[1]!;
  const days = [{ value: `${date}/${date}`, label: near === longDate(date) || date === today ? `${near} بس` : `${near} بس، ${longDate(date)}` }];
  if (until > today) days.push({ value: `${today}/${until}`, label: `أي يوم من النهارده لحد ${longDate(until)}` });

  return (
    <>
      <BookingBar wide={false} clinic={clinic.name} back={dayPage} backLabel="المواعيد">
        <h1 className="text-[28px] font-bold sm:text-[34px]">قايمة انتظار {doctor.name}</h1>
        <p className="mt-1 text-[16px]">
          {forDesk
            ? "أول ما يفضى ميعاد يناسب المريض هيوصله العرض. أول واحد يرد بياخده."
            : sendsForReal(clinic)
              ? "أول ما يفضى ميعاد يناسبك هنبعتلك على واتساب. أول واحد يرد بياخده."
              : "أول ما يفضى ميعاد يناسبك هيظهرلك في صفحة الانتظار. أول واحد ياخده بيبقى بتاعه."}
        </p>
      </BookingBar>
      <main className="mx-auto w-full max-w-2xl px-5 pt-7">
        <WaitForm clinic={slug} doctor={doctor.id} source={source} forDesk={forDesk} booking={booking} dayPage={dayPage} days={days} />
      </main>
    </>
  );
}
