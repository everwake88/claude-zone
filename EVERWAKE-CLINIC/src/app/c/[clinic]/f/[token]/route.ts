import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { bookingHref, getFollowUp } from "@/lib/booking";

/** The link a follow-up's messages give: the booking app, opened on the doctor's day with the follow-up in hand. */
export async function GET(_: NextRequest, { params }: RouteContext<"/c/[clinic]/f/[token]">) {
  const { clinic, token } = await params;
  const f = await getFollowUp(token);
  if (!f || f.clinic.slug !== clinic) redirect(`/c/${clinic}`);
  if (f.booking) redirect(`/c/${clinic}/b/${f.booking}`);
  // Taken back by the doctor, or long past: their doctor's times, as for anyone.
  if (f.state === "closed") redirect(`${bookingHref(clinic, `/${f.specialty}`, null)}#${f.doctor_id}`);
  redirect(bookingHref(clinic, `/${f.specialty}`, null, { follow: token, ...(f.date! >= f.today && { day: f.date! }) }));
}
