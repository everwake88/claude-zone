import "server-only";
import { bookingText, type MessageClinic } from "./messages";
import { whatsappLink } from "./phone";
import type { Staff } from "./session";
import { siteUrl } from "./site";
import { serviceClient, staffClient } from "./supabase/server";
import { addDays, dateOf, formatTime, startOfDay, type IsoDate } from "./time";
import { visitsOf } from "./visit/load";

export type Status = "booked" | "confirmed" | "cancelled" | "arrived" | "in_consultation" | "done" | "no_show";

/** One line of the ledger, ready to show. Everything medical is absent unless RLS allowed it. */
export type DeskRow = {
  id: string;
  startsAt: string;
  time: string;
  day: IsoDate;
  past: boolean;
  status: Status;
  source: string;
  bookedOn: IsoDate;
  bookedTime: string;
  doctorId: string;
  doctor: string;
  patient: string;
  phone: string;
  age: number | null;
  demo: boolean;
  complaint: string | null;
  messages: { id: string; body: string; status: string; error: string | null }[];
  /** Opens the secretary's own WhatsApp with the confirmation written. Null for sample patients. */
  confirmLink: string | null;
  /** The consultation, for its own doctor. */
  visit: { id: string; saved: boolean } | null;
  /** Opens the booking app with this booking in hand, to move it. */
  changeLink: string | null;
};

type Row = {
  id: string; starts_at: string; status: Status; source: string; created_at: string;
  doctors: { id: string; name: string };
  patients: { name: string; phone: string; birth_year: number | null; is_demo: boolean };
  appointment_complaints: { complaint: string } | null;
  notifications: { id: string; body: string; status: string; error: string | null; created_at: string }[];
};

const COLUMNS = `id, starts_at, status, source, created_at,
  doctors(id, name), patients(name, phone, birth_year, is_demo),
  appointment_complaints(complaint), notifications(id, body, status, error, created_at)`;

async function toRows(staff: Staff, rows: Row[]): Promise<DeskRow[]> {
  const tz = staff.clinic.timezone;
  const now = Date.now();
  const year = Number(dateOf(new Date(), tz).slice(0, 4));
  const mine = staff.role === "doctor";
  const [links, visits] = await Promise.all([
    mine ? new Map<string, Links>() : bookingLinks(staff, rows),
    mine ? visitsOf(rows.map((r) => r.id)) : null,
  ]);
  return rows.map((r) => ({
    id: r.id,
    startsAt: r.starts_at,
    time: formatTime(r.starts_at, tz),
    day: dateOf(r.starts_at, tz),
    past: Date.parse(r.starts_at) <= now,
    status: r.status,
    source: r.source,
    bookedOn: dateOf(r.created_at, tz),
    bookedTime: formatTime(r.created_at, tz),
    doctorId: r.doctors.id,
    doctor: r.doctors.name,
    patient: r.patients.name,
    phone: r.patients.phone,
    age: r.patients.birth_year === null ? null : year - r.patients.birth_year,
    demo: r.patients.is_demo,
    complaint: r.appointment_complaints?.complaint ?? null,
    messages: r.notifications.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(({ id, body, status, error }) => ({ id, body, status, error })),
    confirmLink: links.get(r.id)?.confirm ?? null,
    changeLink: links.get(r.id)?.change ?? null,
    visit: visits?.get(r.id) ?? null,
  }));
}

type BookingLine = { id: string; starts_at: string; status: Status; doctors: { name: string }; patients: { name: string; phone: string; is_demo: boolean } };
type Links = { confirm: string | null; change: string };

/** The booking links are server-only, so these are made here, for rows RLS already returned. */
export async function bookingLinks(staff: Staff, rows: BookingLine[]): Promise<Map<string, Links>> {
  const open = rows.filter((r) => (r.status === "booked" || r.status === "confirmed") && Date.parse(r.starts_at) > Date.now());
  if (open.length === 0) return new Map();
  const db = serviceClient();
  const [{ data: tokens }, { data: clinic }, site] = await Promise.all([
    db.from("appointment_tokens").select("appointment_id, token").in("appointment_id", open.map((r) => r.id)),
    db.from("clinics").select("id, name, slug, address, map_url, phone, timezone, wa_phone_id").eq("id", staff.clinic.id).single<MessageClinic>(),
    siteUrl(),
  ]);
  if (!clinic) return new Map();
  const byId = new Map((tokens ?? []).map((t) => [t.appointment_id as string, t.token as string]));
  return new Map(open.flatMap((r) => {
    const token = byId.get(r.id);
    if (!token) return [];
    const text = () => bookingText("booking_confirmed", {
      starts_at: r.starts_at, token, patient: r.patients.name, doctor: r.doctors.name, clinic, phone: r.patients.phone, is_demo: false,
    }, site);
    return [[r.id, {
      confirm: r.patients.is_demo ? null : whatsappLink(r.patients.phone, text()),
      change: `/c/${clinic.slug}/b/${token}/change?src=desk`,
    }]];
  }));
}

export async function loadDay(staff: Staff, day: IsoDate): Promise<DeskRow[]> {
  const tz = staff.clinic.timezone;
  const { data, error } = await (await staffClient()).from("appointments").select(COLUMNS)
    .gte("starts_at", startOfDay(day, tz)).lt("starts_at", startOfDay(addDays(day, 1), tz))
    .order("starts_at").order("created_at").returns<Row[]>();
  if (error) throw new Error(`appointments: ${error.message}`);
  return toRows(staff, data);
}

/** Coming bookings nobody has confirmed yet, soonest first, whatever day they are on. `total` counts them all. */
export async function loadAwaiting(staff: Staff): Promise<{ items: DeskRow[]; total: number }> {
  const { data, count, error } = await (await staffClient()).from("appointments").select(COLUMNS, { count: "exact" })
    .eq("status", "booked").gt("starts_at", new Date().toISOString())
    .order("starts_at").limit(30).returns<Row[]>();
  if (error) throw new Error(`awaiting: ${error.message}`);
  return { items: await toRows(staff, data), total: count ?? data.length };
}
