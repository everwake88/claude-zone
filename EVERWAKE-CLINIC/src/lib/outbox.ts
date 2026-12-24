import "server-only";
import { randomUUID } from "node:crypto";
import { automation, sendsForReal } from "./adapters/automation";
import type { OutMessage, TemplateName } from "./adapters/whatsapp";
import { replies, write, writeDoctorDay, writeFollowUp, writeLab, writeReplyWaiting, type BookingTemplate, type DoctorDay, type Facts, type FollowUpMessage, type LabMessage, type MessageClinic } from "./messages";
import { serviceClient } from "./supabase/server";
import type { Place } from "./turn";

/**
 * Every message leaves through `notifications`. Here one is written and queued; n8n collects
 * the queue. Where nothing may be sent (no n8n, no clinic number, or a sample patient whose
 * made-up number could be somebody's), it is written the same way and marked as a test.
 */
type Draft = {
  clinic: MessageClinic;
  type: TemplateName | "reply";
  key: string;
  to: string | null;
  name: string | null;
  sample?: boolean;
  body: string;
  message: OutMessage;
  expiresAt?: string;
  appointmentId?: string;
  orderId?: string;
  entryId?: string;
  /** What it says about their turn: the line is not to run ahead of what they were told. */
  about?: { ahead: number; turn_at: string };
};

export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await serviceClient().rpc(fn, args);
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data as T;
}

/** Writes them down, each key once. True when something is now waiting for n8n. */
async function queue(drafts: Draft[]): Promise<boolean> {
  const rows = drafts.flatMap((d) => {
    const live = sendsForReal(d.clinic) && !d.sample;
    if (live && !d.to) return []; // a doctor whose number nobody has entered yet
    return [{
      clinic_id: d.clinic.id, type: d.type, template: d.message.template ?? null, dedupe_key: d.key,
      recipient: d.to ?? "", recipient_name: d.name, body: d.body, message: d.message,
      status: live ? "queued" : "mock", appointment_id: d.appointmentId ?? null, order_id: d.orderId ?? null, waitlist_entry_id: d.entryId ?? null, about: d.about ?? null,
      expires_at: d.expiresAt ?? new Date(Date.now() + 86_400_000).toISOString(),
    }];
  });
  if (!rows.length) return false;
  const { data, error } = await serviceClient().from("notifications")
    .upsert(rows, { onConflict: "clinic_id,dedupe_key", ignoreDuplicates: true }).select("status");
  if (error) throw new Error(`notifications: ${error.message}`);
  return data.some((r) => r.status === "queued");
}

function draft(type: Parameters<typeof write>[0], f: Facts, key: string, expiresAt?: string): Draft {
  return {
    ...write(type, f), clinic: f.clinic, type, key, to: f.phone, name: f.patient, sample: f.is_demo,
    appointmentId: f.appointment_id, entryId: f.entry_id, expiresAt,
    ...(f.turn_at && { about: { ahead: f.ahead!, turn_at: f.turn_at } }),
  };
}

type Waiting = { key: string; expires_at: string };

/**
 * The front desk reads `body`; `message`, with the patient's own words in it, never leaves the
 * server. A sample patient has no secrets, and showing the clinic what is sent is the point of one.
 */
function labDraft(m: LabMessage & Waiting): Draft {
  const { note, ...written } = writeLab(m);
  return {
    ...written, body: m.is_demo ? written.body : note, clinic: m.clinic, key: m.key, to: m.phone, name: m.patient, sample: m.is_demo,
    // Two templates, one kind of news: which of them it was would say something about the tests.
    type: m.type === "lab_result_pickup" ? "lab_result_ready" : m.type,
    orderId: m.order_id, expiresAt: m.expires_at,
  };
}

type Due = Waiting & (
  | LabMessage
  | FollowUpMessage
  | ({ type: BookingTemplate } & Facts)
  | ({ type: "doctor_day_schedule" } & DoctorDay));

/**
 * Whatever is due now: reminders, days that were closed, the doctors' morning lists, waitlist offers, places in today's
 * line, follow-ups. n8n asks every five minutes, and it also runs right after a cancellation, so the freed time
 * is offered at once, and after every step of a line.
 */
export async function queueDue(): Promise<boolean> {
  const due = await rpc<Due[]>("due_messages");
  return queue(due.map((d) => {
    if ("order_id" in d) return labDraft(d);
    const known = { clinic: d.clinic, key: d.key, to: d.phone, expiresAt: d.expires_at };
    switch (d.type) {
      case "doctor_day_schedule": return { ...writeDoctorDay(d), ...known, type: d.type, name: d.doctor };
      case "follow_up_open":
      case "follow_up_reminder": return { ...writeFollowUp(d), ...known, type: d.type, name: d.patient, sample: d.is_demo };
      default: return draft(d.type, d, d.key, d.expires_at);
    }
  }));
}

/** The patient is on their result's page, waiting: a code to their number, or a new link when the old one ran out. */
export async function sendForResult(what: "ask_result_code" | "renew_result_link", token: string): Promise<{ ok: boolean; code?: string; shown?: string }> {
  const made = await rpc<({ ok: true } & LabMessage & Waiting) | { ok: false; code: string }>(what, { p_token: token });
  if (!made.ok) return made;
  if (await queue([labDraft(made)])) await automation().wake().catch((e) => console.error("wake failed", e));
  // Nobody holds a sample patient's phone, so the page itself says what would have reached it.
  const shown = !made.is_demo ? undefined : made.type === "result_link_code" ? made.otp : made.type === "lab_result_ready" ? made.token : undefined;
  return { ok: true, shown };
}

const facts = (by: { p_id: string } | { p_token: string }) => rpc<Facts | null>("appointment_facts", by);

export type BookingNews = "booking_received" | "booking_confirmed" | "booking_moved" | "booking_cancelled";

/** For after(): the booking is already saved, so a message that fails is logged, not shown. */
export async function announce(news: BookingNews, appointmentId: string): Promise<void> {
  try {
    const f = await facts({ p_id: appointmentId });
    if (!f) return;
    // Moving twice is two pieces of news; a second tap on the same button is not.
    const key = `${news}:${appointmentId}${news === "booking_moved" ? `:${Date.parse(f.starts_at)}` : ""}`;
    const waiting = [await queue([draft(news, f, key)]), await queueDue()];
    if (waiting.includes(true)) await automation().wake();
  } catch (error) {
    // Anything already queued still goes out when n8n next asks.
    console.error("message failed", news, appointmentId, error);
  }
}

/** The same, for changes that have no message of their own but may free a time or move a line. */
export async function passItOn(): Promise<void> {
  try {
    if (await queueDue()) await automation().wake();
  } catch (error) {
    console.error("messages failed", error);
  }
}

// ------------------------------------------------------------------ what patients answer

type Result = { ok: boolean; code?: string; id?: string };

/** The first word of every button of ours that does something to a booking. */
export const isTap = (code: string | undefined) => /^(confirm|cancel|move|take|skip|follow|other):/.test(code ?? "");

/** Does what a tapped button says and returns the reply. Null for a code that isn't ours. */
async function act(code: string, site: string): Promise<{ facts: Facts; body: string } | null> {
  const [action, token, opening] = code.split(":");
  if (!token || !/^[\w-]{24}$/.test(token)) return null;

  if (action === "take" || action === "skip") {
    if (!opening || !/^[0-9a-f-]{36}$/.test(opening)) return null;
    const entry = await rpc<{ patient: { name: string } } | null>("waitlist_by_token", { p_token: token });
    if (!entry) return null;
    const f = await waitlistFacts(token);
    if (action === "skip") {
      await rpc("decline_offer", { p_token: token, p_opening: opening });
      return { facts: f, body: replies.skipped };
    }
    const taken = await rpc<Result>("accept_offer", { p_token: token, p_opening: opening });
    if (!taken.ok) return { facts: f, body: taken.code === "taken" ? replies.tooLate : replies.notWaiting };
    const booked = (await facts({ p_id: taken.id! }))!;
    return { facts: booked, body: replies.taken(booked, site) };
  }

  if (action === "follow" || action === "other") {
    const known = await rpc<(Omit<Facts, "starts_at"> & { state: string }) | null>("follow_up_by_token", { p_token: token });
    if (!known) return null;
    const f = { ...known, starts_at: "" };
    // Their link opens whatever is true now: the times, or the booking they already have.
    if (action === "other") return { facts: f, body: (f.state === "closed" ? replies.notFollowing : replies.chooseFollowUp)(f, site) };
    if (!opening || !/^\d{10}$/.test(opening)) return null;
    const done = await rpc<Result>("book_follow_up", { p_token: token, p_at: new Date(Number(opening) * 1000).toISOString(), p_tap: true });
    if (!done.ok) return { facts: f, body: (done.code === "closed" ? replies.notFollowing : replies.timeGone)(f, site) };
    const booked = (await facts({ p_id: done.id! }))!;
    const ahead = booked.status === "confirmed" && Date.parse(booked.starts_at) > Date.now();
    return { facts: booked, body: (ahead ? replies.taken : replies.notFollowing)(booked, site) };
  }

  if (action !== "confirm" && action !== "cancel" && action !== "move") return null;
  const before = await facts({ p_token: token });
  if (!before) return null;
  if (before.status === "cancelled") return { facts: before, body: replies.wasCancelled(before, site) };
  if (action === "move") {
    const open = ["booked", "confirmed"].includes(before.status!) && Date.parse(before.starts_at) > Date.now();
    return { facts: before, body: open ? replies.change(before, site) : await lateAnswer(before, token, site) };
  }
  const done = await rpc<Result>(action === "confirm" ? "confirm_booking_by_token" : "cancel_booking_by_token", { p_token: token });
  // An old reminder's button, tapped after the clinic closed that day.
  if (!done.ok) return { facts: before, body: before.away ? replies.away(before, site) : await lateAnswer(before, token, site) };
  return { facts: before, body: (action === "confirm" ? replies.confirmed : replies.cancelled)(before, site) };
}

/** Too late to change it. But on the day they may still be waiting for their turn. */
async function lateAnswer(f: Facts, token: string, site: string): Promise<string> {
  const booking = await rpc<{ turn: Place | null } | null>("booking_by_token", { p_token: token });
  return booking?.turn ? replies.inLine(f, booking.turn, site) : replies.over(f, site);
}

/** A waiting patient has no booking to read the facts from. */
async function waitlistFacts(token: string): Promise<Facts> {
  const { data, error } = await serviceClient().from("waitlist_entries")
    .select("id, patients(name, phone, is_demo), doctors(name, clinics(id, slug, name, timezone, phone, wa_phone_id))")
    .eq("token", token)
    .single<{ id: string; patients: { name: string; phone: string; is_demo: boolean }; doctors: { name: string; clinics: MessageClinic } }>();
  if (error) throw new Error(`waitlist_entries: ${error.message}`);
  return {
    clinic: data.doctors.clinics, doctor: data.doctors.name, patient: data.patients.name, phone: data.patients.phone,
    is_demo: data.patients.is_demo, starts_at: "", token, entry_id: data.id,
  };
}

/** @param from whoever tapped: a number, or Meta's id for someone who hides theirs. */
export async function answer(code: string, site: string, key: string, from?: string): Promise<boolean> {
  const done = await act(code, site);
  if (!done) return false;
  const f = done.facts;
  await queue([{
    clinic: f.clinic, type: "reply", key, to: from ?? f.phone, name: f.patient, sample: f.is_demo,
    body: done.body, message: { buttons: [] }, appointmentId: f.appointment_id, entryId: f.entry_id,
  }]);
  await queueDue();
  return true;
}

export async function answered(clinic: string, key: string): Promise<boolean> {
  const { count, error } = await serviceClient().from("notifications").select("id", { count: "exact", head: true })
    .eq("clinic_id", clinic).eq("dedupe_key", key);
  if (error) throw new Error(`notifications: ${error.message}`);
  return Boolean(count);
}

/** Test mode: the secretary taps the button the patient would have tapped. */
export async function tapInTestMode(code: string, site: string): Promise<boolean> {
  return answer(code, site, `reply:test:${randomUUID()}`);
}

/** The day to answer on WhatsApp is over: asks them to tap, once for each time they wrote. */
export async function askToContinue(v: { id: string; clinic: MessageClinic; to: string; name: string | null; is_demo: boolean; last_patient_at: string }): Promise<void> {
  const waiting = await queue([{
    ...writeReplyWaiting(v.clinic, v.id), clinic: v.clinic, type: "reply_waiting", key: `reply_waiting:${v.id}:${Date.parse(v.last_patient_at)}`,
    to: v.to, name: v.name, sample: v.is_demo,
  }]);
  if (waiting) await automation().wake().catch((e) => console.error("wake failed", e));
}
