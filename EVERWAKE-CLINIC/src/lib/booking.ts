import "server-only";
import { cache } from "react";
import { publicClient, serviceClient } from "./supabase/server";
import type { IsoDate } from "./time";

export type Clinic = {
  slug: string; name: string; about: string | null; address: string | null; map_url: string | null;
  phone: string | null; logo_url: string | null; timezone: string;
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
  starts_at: string; ends_at: string; fee: number; upcoming: boolean;
  clinic: Clinic;
  specialty: { slug: string; name: string };
  doctor: DoctorCard;
  patient: { name: string };
};

async function call<T>(client: ReturnType<typeof publicClient>, fn: string, args: Record<string, unknown>) {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T | null;
}

export const getClinic = cache((slug: string) => call<ClinicHome>(publicClient(), "booking_clinic", { p_slug: slug }));

export const getDay = cache((slug: string, specialty: string, date: IsoDate | null) =>
  call<ClinicDay>(publicClient(), "booking_day", { p_slug: slug, p_specialty: specialty, p_date: date }));

export const getSlot = cache((slug: string, doctor: string, at: string) =>
  call<ClinicSlot>(publicClient(), "booking_slot", { p_slug: slug, p_doctor: doctor, p_at: at }));

export const getBooking = cache(async (token: string) =>
  /^[\w-]{24}$/.test(token) ? call<Booking>(serviceClient(), "booking_by_token", { p_token: token }) : null);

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
