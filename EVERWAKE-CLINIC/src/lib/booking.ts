import "server-only";
import { cache } from "react";
import { priceText } from "./arabic";
import { publicClient, serviceClient } from "./supabase/server";
import type { IsoDate } from "./time";
import type { Place } from "./turn";

export type Clinic = {
  slug: string; name: string; about: string | null; address: string | null; map_url: string | null;
  phone: string | null; logo_url: string | null; timezone: string;
  /** Has its own WhatsApp number connected. */
  whatsapp: boolean;
};
export type Slot = { at: string; free: boolean };
type DoctorCard = { id: string; name: string; title: string; photo_url: string | null };

export type ClinicHome = {
  clinic: Clinic;
  today: IsoDate;
  specialties: { slug: string; name: string; keywords: string[]; doctors: (DoctorCard & { next_free: string | null })[] }[];
};
export type ClinicDay = {
  clinic: Clinic;
  specialty: { slug: string; name: string };
  today: IsoDate;
  date: IsoDate;
  days: { date: IsoDate; total: number; free: number }[];
  doctors: (DoctorCard & { bio: string; fee: number; slots: Slot[]; next_free: string | null })[];
};
export type ClinicSlot = {
  clinic: Clinic;
  today: IsoDate;
  specialty: { slug: string; name: string };
  doctor: DoctorCard & { fee: number };
  date: IsoDate;
  slots: Slot[];
};
export type Booking = {
  id: string;
  status: "booked" | "confirmed" | "cancelled" | "arrived" | "in_consultation" | "done" | "no_show";
  type: "new" | "follow_up";
  starts_at: string; ends_at: string; fee: number; upcoming: boolean;
  /** On the day itself, until they have been in. */
  turn: Place | null;
  /** The clinic closed that day after they had booked it: they are to choose another time. */
  away: boolean;
  today: IsoDate;
  clinic: Clinic;
  specialty: { slug: string; name: string };
  doctor: DoctorCard;
  patient: { name: string };
  /** Their waitlist link, if they asked to hear about an earlier time. */
  waitlist: string | null;
};
/** Still theirs to confirm, move or cancel. */
export const isOpen = (b: Booking) => b.upcoming && (b.status === "booked" || b.status === "confirmed");

/** A day the doctor asked them back on (see follow_up_by_token). Their link books it without a form. */
export type FollowUp = {
  clinic: { slug: string; name: string; timezone: string };
  specialty: string; doctor: string; doctor_id: string; patient: string; token: string;
  date: IsoDate | null; today: IsoDate;
  state: "open" | "booked" | "closed";
  /** The time nobody else can book until then. */
  held: { at: string; until: string } | null;
  booking: string | null;
};

export const PREFERENCES = ["any", "morning", "afternoon", "evening"] as const;
export type Preference = (typeof PREFERENCES)[number];
export type WaitlistEntry = {
  status: "waiting" | "booked" | "cancelled" | "missed";
  from: IsoDate; to: IsoDate; preference: Preference;
  today: IsoDate;
  clinic: Clinic;
  specialty: { slug: string; name: string };
  doctor: DoctorCard & { fee: number };
  patient: { name: string };
  booking: { token: string; starts_at: string } | null;
  offers: { opening: string; starts_at: string }[];
};

async function call<T>(client: ReturnType<typeof publicClient>, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T | null;
}

export const getClinic = cache((slug: string) => call<ClinicHome>(publicClient(), "booking_clinic", { p_slug: slug }));

/** Null for a clinic that isn't there. For titles; the front page asks for everything. */
export const getClinicName = cache((slug: string) => call<string>(publicClient(), "clinic_name", { p_slug: slug }));

/** @param follow a follow-up's token: only its doctor, its held time and its price. */
export const getDay = cache((slug: string, specialty: string, date: IsoDate | null, follow: string | null = null) =>
  call<ClinicDay>(publicClient(), "booking_day", { p_slug: slug, p_specialty: specialty, p_date: date, p_follow: follow }));

export const getSlot = cache((slug: string, doctor: string, at: string, follow: string | null = null) =>
  call<ClinicSlot>(publicClient(), "booking_slot", { p_slug: slug, p_doctor: doctor, p_at: at, p_follow: follow }));

/** One doctor and one bookable day, for the waitlist form. Null for a day outside the clinic's calendar. */
export async function getDoctorDay(slug: string, doctor: string, day: IsoDate) {
  if (!isUuid(doctor)) return null;
  const slot = await getSlot(slug, doctor, `${day}T12:00:00Z`);
  const all = slot && (await getDay(slug, slot.specialty.slug, day));
  return all && { ...slot, last: all.days.at(-1)!.date };
}

export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
export const isToken = (value: string) => /^[\w-]{24}$/.test(value);

export const getBooking = cache(async (token: string) =>
  isToken(token) ? call<Booking>(serviceClient(), "booking_by_token", { p_token: token }) : null);

export const getWaitlistEntry = cache(async (token: string) =>
  isToken(token) ? call<WaitlistEntry>(serviceClient(), "waitlist_by_token", { p_token: token }) : null);

/** The booking being moved, when the address carries one that still can be. */
export async function getBookingToMove(token: unknown, clinic: string): Promise<Booking | null> {
  const booking = typeof token === "string" ? await getBooking(token) : null;
  return booking && booking.clinic.slug === clinic && isOpen(booking) ? booking : null;
}

export const getFollowUp = cache(async (token: string) =>
  isToken(token) ? call<FollowUp>(serviceClient(), "follow_up_by_token", { p_token: token }) : null);

/** The follow-up being booked, when the address carries one that still can be. */
export async function getFollowUpInHand(token: unknown, clinic: string): Promise<FollowUp | null> {
  const follow = typeof token === "string" ? await getFollowUp(token) : null;
  return follow && follow.clinic.slug === clinic && follow.state === "open" ? follow : null;
}

/** What they pay and for what. Moved to another time with the same doctor, a booking keeps its price. */
export function priceOf(doctor: { id: string; fee: number }, moving: Booking | null, follow: FollowUp | null): { what: string; text: string; free: boolean } {
  const kept = moving && moving.doctor.id === doctor.id ? moving : null;
  const fee = kept ? kept.fee : doctor.fee;
  return { what: follow || kept?.type === "follow_up" ? "المتابعة" : "الكشف", text: priceText(fee), free: fee === 0 };
}

// ------------------------------------------------------------------ where a booking came from

/** What a QR code or link may claim. "desk" also needs a signed-in secretary; see the action. */
const LINK_SOURCES = ["qr", "instagram", "facebook", "whatsapp", "messenger", "desk"] as const;
export type LinkSource = (typeof LINK_SOURCES)[number];

export function readSource(value: unknown): LinkSource | null {
  return LINK_SOURCES.find((s) => s === value) ?? null;
}

/** Builds a booking address and carries the source tag along with it. */
export function bookingHref(clinic: string, path: string, source: LinkSource | null, query: Record<string, string> = {}): string {
  const params = new URLSearchParams(query);
  if (source) params.set("src", source);
  const qs = params.toString();
  return `/c/${clinic}${path}${qs ? `?${qs}` : ""}`;
}
