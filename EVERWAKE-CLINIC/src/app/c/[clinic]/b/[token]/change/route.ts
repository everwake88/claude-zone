import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { bookingHref, getBookingToMove, readSource } from "@/lib/booking";
import { dateOf } from "@/lib/time";

/** The link behind «تغيير الميعاد»: the booking app, opened on their day (when that is closed, the first with a free time) with their booking in hand. */
export async function GET(request: NextRequest, { params }: RouteContext<"/c/[clinic]/b/[token]/change">) {
  const { clinic, token } = await params;
  const booking = await getBookingToMove(token, clinic);
  if (!booking) redirect(`/c/${clinic}/b/${token}`);
  const source = readSource(request.nextUrl.searchParams.get("src"));
  redirect(bookingHref(clinic, `/${booking.specialty.slug}`, source, { ...(!booking.away && { day: dateOf(booking.starts_at, booking.clinic.timezone) }), change: token }));
}
