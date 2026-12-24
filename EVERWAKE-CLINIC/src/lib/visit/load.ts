import "server-only";
import type { Staff } from "../session";
import { serviceClient, staffClient } from "../supabase/server";
import { dateOf, longDate, type IsoDate } from "../time";
import type { Value } from "../lab";
import { followUpNews, type Hours, type News } from "./follow-up";
import { SECTIONS, telltales, type Report } from "./report";
import type { Turn, Voices } from "./talk";

export type LabResult = { id: string; test: string; name: string; prep: string | null; status: string; values: Value[]; file: boolean };
export type LabOrder = { id: string; date: IsoDate; items: LabResult[] };
export type LabTest = { id: string; name: string; code: string; prep: string | null; hours: number };
export type Past = { id: string; date: IsoDate; report: Report; followUp: IsoDate | null };

export type Visit = {
  id: string;
  startedAt: string;
  ended: boolean;
  saved: boolean;
  transcript: Turn[];
  voices: Voices;
  report: Report | null;
  followUp: IsoDate | null;
  followUpText: string | null;
  /** Whether the patient was reminded of it, and whether they booked. */
  followUpNews: News | null;
  hours: Hours;
  /** Someone at the desk already let the next patient in. */
  passedOn: boolean;
  bookedAt: string;
  complaint: string | null;
  day: IsoDate;
  doctor: { id: string; name: string; specialty: { slug: string; name: string } };
  patient: { id: string; name: string; age: number | null; demo: boolean };
  summary: string | null;
  past: Past[];
  /** Earlier visits whose report is still a draft. */
  unsaved: { id: string; date: IsoDate }[];
  /** Tests from earlier visits. */
  labs: LabOrder[];
  /** This visit's own order, and what became of the instructions sent to the patient. */
  order: (LabOrder & { told: string | null }) | null;
  /** What may be ordered now; null once the visit is days behind. */
  tests: LabTest[] | null;
};

type Row = {
  id: string; started_at: string; ended_at: string | null; transcript: Turn[]; voices: Voices; report: Report | null; report_status: "draft" | "saved"; follow_up_date: IsoDate | null;
  patients: { id: string; name: string; birth_year: number | null; is_demo: boolean };
  doctors: { id: string; name: string; specialties: { slug: string; name: string } };
  appointments: { id: string; starts_at: string; status: string; appointment_complaints: { complaint: string } | null };
};
type OrderRow = {
  id: string; visit_id: string; created_at: string;
  lab_order_items: { id: string; test_id: string; status: string; lab_tests: { name: string; prep_instructions: string | null }; lab_results: Result | Result[] | null }[];
};
type Result = { values: Record<string, unknown>; file_path: string | null; approved_at: string | null };
/** The database lets a doctor order for three days after the visit began. */
const ORDERING = 3 * 86_400_000;

const COLUMNS = `id, started_at, ended_at, transcript, voices, report, report_status, follow_up_date,
  patients(id, name, birth_year, is_demo), doctors(id, name, specialties(slug, name)), appointments(id, starts_at, status, appointment_complaints(complaint))`;

/** One consultation and everything this doctor knows about the patient. Null for anyone else: the row policies see to it. */
export async function loadVisit(staff: Staff, id: string): Promise<Visit | null> {
  const db = await staffClient();
  const tz = staff.clinic.timezone;
  const { data: v, error } = await db.from("visits").select(COLUMNS).eq("id", id).maybeSingle<Row>();
  if (error) throw new Error(`visits: ${error.message}`);
  if (!v) return null;
  const recent = Date.now() - Date.parse(v.started_at) < ORDERING;
  const [summary, others, orders, tests] = await Promise.all([
    db.from("patient_doctor_summaries").select("summary").eq("patient_id", v.patients.id).eq("doctor_id", v.doctors.id).maybeSingle<{ summary: string }>(),
    db.from("visits").select("id, started_at, report, report_status, follow_up_date, words:transcript->0").eq("patient_id", v.patients.id).eq("doctor_id", v.doctors.id)
      .neq("id", v.id).order("started_at", { ascending: false }).limit(60)
      .returns<{ id: string; started_at: string; report: Report | null; report_status: string; follow_up_date: IsoDate | null; words: unknown }[]>(),
    db.from("lab_orders").select("id, visit_id, created_at, lab_order_items(id, test_id, status, lab_tests(name, prep_instructions), lab_results(values, file_path, approved_at))").eq("patient_id", v.patients.id)
      .eq("ordering_doctor_id", v.doctors.id).neq("status", "cancelled").order("created_at", { ascending: false }).limit(20).returns<OrderRow[]>(),
    recent ? db.from("lab_tests").select("id, name, code, prep:prep_instructions, hours:turnaround_hours").eq("active", true).order("name").returns<LabTest[]>() : null,
    db.rpc("saw_results", { p_patient: v.patients.id }), // they are on the screen now
    // Kept for compliance and shown to nobody (SPEC rule 6).
    serviceClient().from("access_log").insert({ clinic_id: staff.clinic.id, profile_id: staff.id, subject: "visit", subject_id: v.id }),
  ]);
  const today = dateOf(new Date(), tz);
  const [news, hours] = await Promise.all([v.report_status === "saved" && v.follow_up_date ? newsOf(db, v, v.follow_up_date, today, tz) : null, hoursOf(db, v.doctors.id, today)]);
  const labs = (orders.data ?? []).map((o) => ({ visit: o.visit_id, ...readOrder(o, tz) }));
  const mine = labs.find((o) => o.visit === v.id);
  // What was sent to a patient is the desk's to read; that it arrived is worth a line to the doctor.
  const told = mine && (await serviceClient().from("notifications").select("status").eq("order_id", mine.id).eq("type", "lab_prep").neq("status", "skipped")
    .order("created_at", { ascending: false }).limit(1).maybeSingle<{ status: string }>()).data;
  const day = dateOf(v.started_at, tz);
  const before = (others.data ?? []).filter((o) => o.started_at < v.started_at);
  // The summary speaks of the newest report. Beside an older visit it would be out of its time.
  const newest = !(others.data ?? []).some((o) => o.report_status === "saved" && o.started_at > v.started_at);
  return {
    id: v.id, startedAt: v.started_at, ended: v.ended_at !== null, saved: v.report_status === "saved", transcript: v.transcript, voices: v.voices,
    report: v.report, followUp: v.follow_up_date, followUpText: v.follow_up_date && longDate(v.follow_up_date), followUpNews: news, hours, day, bookedAt: v.appointments.starts_at, complaint: v.appointments.appointment_complaints?.complaint ?? null,
    passedOn: v.ended_at === null && v.appointments.status !== "in_consultation",
    doctor: { id: v.doctors.id, name: v.doctors.name, specialty: v.doctors.specialties },
    patient: { id: v.patients.id, name: v.patients.name, demo: v.patients.is_demo, age: v.patients.birth_year === null ? null : Number(day.slice(0, 4)) - v.patients.birth_year },
    summary: newest ? (summary.data?.summary ?? null) : null,
    past: before.flatMap((o) => (o.report_status === "saved" && o.report ? [{ id: o.id, date: dateOf(o.started_at, tz), report: o.report, followUp: o.follow_up_date }] : [])),
    unsaved: before.filter((o) => o.report_status === "draft" && (o.report || o.words)).map((o) => ({ id: o.id, date: dateOf(o.started_at, tz) })),
    labs: labs.filter((o) => o !== mine),
    order: mine ? { ...mine, told: told?.status ?? null } : null,
    tests: tests?.data ?? null,
  };
}

type Db = Awaited<ReturnType<typeof staffClient>>;

async function newsOf(db: Db, v: Row, date: IsoDate, today: IsoDate, timezone: string): Promise<News> {
  const [clinic, next, told, mine] = await Promise.all([
    db.from("clinics").select("days:settings->follow_up_days").single<{ days: number | null }>(),
    // Any later booking with this doctor is the patient coming back, however it was made.
    db.from("appointments").select("starts_at, status").eq("patient_id", v.patients.id).eq("doctor_id", v.doctors.id).neq("id", v.appointments.id)
      .gt("starts_at", v.started_at).in("status", ["booked", "confirmed", "arrived", "in_consultation", "done"]).order("starts_at").limit(20)
      .returns<{ starts_at: string; status: string }[]>(),
    serviceClient().from("notifications").select("status").in("type", ["follow_up_reminder", "follow_up_open"]).like("dedupe_key", `follow_up:${v.id}:%`).neq("status", "skipped")
      .order("created_at", { ascending: false }).limit(1).maybeSingle<{ status: string }>(),
    db.from("follow_ups").select("reminded_at").eq("visit_id", v.id).maybeSingle<{ reminded_at: string | null }>(),
  ]);
  // One that was made and never marked is neither a visit nor a booking to wait for.
  const booking = (next.data ?? []).find((a) => (a.status !== "booked" && a.status !== "confirmed") || Date.parse(a.starts_at) > Date.now()) ?? null;
  // A reminder of a day the doctor has since changed is no news.
  const status = mine.data?.reminded_at ? told.data?.status ?? null : null;
  return followUpNews({ date, today, timezone, ahead: clinic.data?.days ?? 2, told: status, booking });
}

async function hoursOf(db: Db, doctor: string, today: IsoDate): Promise<Hours> {
  const [week, dates] = await Promise.all([
    db.from("doctor_schedules").select("weekday").eq("doctor_id", doctor).returns<{ weekday: number }[]>(),
    db.from("schedule_exceptions").select("date, closed").or(`doctor_id.is.null,doctor_id.eq.${doctor}`).gte("date", today).returns<{ date: IsoDate; closed: boolean }[]>(),
  ]);
  const on = (closed: boolean) => (dates.data ?? []).filter((d) => d.closed === closed).map((d) => d.date);
  return { weekdays: [...new Set((week.data ?? []).map((w) => w.weekday))], closed: on(true), extra: on(false) };
}

function readOrder(o: OrderRow, timezone: string): LabOrder {
  return {
    id: o.id, date: dateOf(o.created_at, timezone),
    items: o.lab_order_items.map((i) => {
      const result = Array.isArray(i.lab_results) ? i.lab_results[0] : i.lab_results;
      const ready = result?.approved_at ? result : null;
      return { id: i.id, test: i.test_id, name: i.lab_tests.name, prep: i.lab_tests.prep_instructions, status: i.status, values: ready ? readValues(ready.values) : [], file: Boolean(ready?.file_path) };
    }).sort((a, b) => a.name.localeCompare(b.name, "ar")),
  };
}

/** Results are kept as {"items": [{label, value, unit, range, flag}]}. The lab marks what is high or low; nothing here judges a number. */
function readValues(values: Record<string, unknown>): LabResult["values"] {
  const items = Array.isArray(values.items) ? (values.items as Record<string, unknown>[]) : [];
  const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : undefined);
  return items.flatMap((i) => {
    const value = text(i.value);
    return value === undefined ? [] : [{ label: text(i.label) ?? "", value, unit: text(i.unit), range: text(i.range), flag: i.flag === "high" || i.flag === "low" ? i.flag : undefined }];
  });
}

export type NewResult = { visit: string; patient: string; at: string; tests: string[]; left: number };
/** Results the lab approved since this doctor last opened the patient. */
export async function loadNewResults(): Promise<NewResult[]> {
  const { data, error } = await (await staffClient()).rpc("new_results");
  if (error) throw new Error(`new_results: ${error.message}`);
  return data as NewResult[];
}

export type Waiting = { id: string; patient: string; startedAt: string };
/** Consultations with words or a draft and no saved report, except the one going on now. */
export async function loadUnsaved(): Promise<Waiting[]> {
  const { data, error } = await (await staffClient()).from("visits").select("id, started_at, ended_at, report, words:transcript->0, patients(name), appointments(status)")
    .eq("report_status", "draft").order("started_at", { ascending: false }).limit(50)
    .returns<{ id: string; started_at: string; ended_at: string | null; report: unknown; words: unknown; patients: { name: string }; appointments: { status: string } }[]>();
  if (error) throw new Error(`visits: ${error.message}`);
  return data.filter((v) => (v.report || v.words) && (v.ended_at || v.appointments.status !== "in_consultation")).map((v) => ({ id: v.id, patient: v.patients.name, startedAt: v.started_at }));
}

/** Names worth recognising: the clinic's tests, and every Latin word in this doctor's last reports. */
export async function termsFor(doctorId: string): Promise<string[]> {
  const db = await staffClient();
  const [{ data: tests }, { data: visits }] = await Promise.all([
    db.from("lab_tests").select("code, name").eq("active", true).returns<{ code: string; name: string }[]>(),
    db.from("visits").select("report").eq("doctor_id", doctorId).eq("report_status", "saved").order("saved_at", { ascending: false }).limit(60).returns<{ report: Report }[]>(),
  ]);
  const own = (visits ?? []).flatMap(({ report }) => SECTIONS.flatMap(({ key }) => report[key].flatMap((l) => l.text.match(/[A-Za-z][A-Za-z-]{2,}/g) ?? [])));
  const seen = new Map(own.map((w) => [w.toLowerCase(), w]));
  return [...(tests ?? []).flatMap((t) => [t.name, t.code]), ...seen.values()].filter((w) => telltales(w).length > 0 || /[\u0600-\u06ff]/.test(w)).slice(0, 200);
}

/** Which of these appointments already have a consultation, for the doctor whose they are. */
export async function visitsOf(appointments: string[]): Promise<Map<string, { id: string; saved: boolean }>> {
  if (appointments.length === 0) return new Map();
  const { data, error } = await (await staffClient()).from("visits").select("id, appointment_id, report_status").in("appointment_id", appointments)
    .returns<{ id: string; appointment_id: string; report_status: string }[]>();
  if (error) throw new Error(`visits: ${error.message}`);
  return new Map(data.map((v) => [v.appointment_id, { id: v.id, saved: v.report_status === "saved" }]));
}
