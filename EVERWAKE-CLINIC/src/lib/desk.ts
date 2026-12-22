import "server-only";
import { bookingText } from "./messages";
import { whatsappLink } from "./phone";
import type { Staff } from "./session";
import { siteUrl } from "./site";
import { serviceClient, staffClient } from "./supabase/server";
import { addDays, dateOf, formatTime, startOfDay, type IsoDate } from "./time";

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
  messages: { id: string; body: string; status: string }[];
  /** Opens the secretary's own WhatsApp with the confirmation written. Null for sample patients. */
  confirmLink: string | null;
};

type Row = {
  id: string; starts_at: string; status: Status; source: string; created_at: string;
  doctors: { id: string; name: string };
  patients: { name: string; phone: string; birth_year: number | null; is_demo: boolean };
  appointment_complaints: { complaint: string } | null;
  notifications: { id: string; body: string; status: string; created_at: string }[];
};

const COLUMNS = `id, starts_at, status, source, created_at,
  doctors(id, name), patients(name, phone, birth_year, is_demo),
  appointment_complaints(complaint), notifications(id, body, status, created_at)`;

async function toRows(staff: Staff, rows: Row[]): Promise<DeskRow[]> {
  const tz = staff.clinic.timezone;
  const now = Date.now();
  const year = Number(dateOf(new Date(), tz).slice(0, 4));
  const links = staff.role === "doctor" ? new Map<string, string>() : await confirmLinks(staff, rows);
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
    messages: r.notifications.sort((a, b) => a.created_at.localeCompare(b.created_at)).map(({ id, body, status }) => ({ id, body, status })),
    confirmLink: links.get(r.id) ?? null,
  }));
}

/** The booking links are server-only, so the message is written here, for rows RLS already returned. */
async function confirmLinks(staff: Staff, rows: Row[]): Promise<Map<string, string>> {
  const real = rows.filter((r) => !r.patients.is_demo && (r.status === "booked" || r.status === "confirmed"));
  if (real.length === 0) return new Map();
  const db = serviceClient();
  const [{ data: tokens }, { data: clinic }, site] = await Promise.all([
    db.from("appointment_tokens").select("appointment_id, token").in("appointment_id", real.map((r) => r.id)),
    db.from("clinics").select("name, slug, address, timezone").eq("id", staff.clinic.id).single(),
    siteUrl(),
  ]);
  if (!clinic) return new Map();
  const byId = new Map((tokens ?? []).map((t) => [t.appointment_id as string, t.token as string]));
  return new Map(real.map((r) => [r.id, whatsappLink(r.patients.phone, bookingText("booking_confirmed", site, {
    starts_at: r.starts_at, token: byId.get(r.id) ?? null, patient: r.patients.name, doctor: r.doctors.name, clinic,
  }))]));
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
