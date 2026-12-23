import "server-only";
import { randomUUID } from "node:crypto";
import { automation, sendsForReal } from "./adapters/automation";
import type { OutMessage, TemplateName } from "./adapters/whatsapp";
import { replies, write, writeDoctorDay, type DoctorDay, type Facts, type MessageClinic } from "./messages";
import { serviceClient } from "./supabase/server";
import { dateOf } from "./time";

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
  entryId?: string;
};

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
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
      status: live ? "queued" : "mock", appointment_id: d.appointmentId ?? null, waitlist_entry_id: d.entryId ?? null,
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
  };
}

type Due = { key: string; expires_at: string } & (
  | ({ type: Exclude<TemplateName, "doctor_day_schedule"> } & Facts)
  | ({ type: "doctor_day_schedule" } & DoctorDay));

/**
 * Whatever is due now: reminders, the doctors' morning lists, waitlist offers. n8n asks every
 * five minutes, and it also runs right after a cancellation so the freed time is offered at once.
 */
export async function queueDue(): Promise<boolean> {
  const due = await rpc<Due[]>("due_messages");
  return queue(due.map((d) =>
    d.type === "doctor_day_schedule"
      ? { ...writeDoctorDay(d), clinic: d.clinic, type: d.type, key: d.key, to: d.phone, name: d.doctor, expiresAt: d.expires_at }
      : draft(d.type, d, d.key, d.expires_at)));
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

/** The same, for changes that have no message of their own but may free a time. */
export async function passItOn(): Promise<void> {
  try {
    if (await queueDue()) await automation().wake();
  } catch (error) {
    console.error("messages failed", error);
  }
}

// ------------------------------------------------------------------ what patients answer

type Result = { ok: boolean; code?: string; id?: string };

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

  if (action !== "confirm" && action !== "cancel" && action !== "move") return null;
  const before = await facts({ p_token: token });
  if (!before) return null;
  if (before.status === "cancelled") return { facts: before, body: replies.wasCancelled(before, site) };
  if (action === "move") {
    const open = ["booked", "confirmed"].includes(before.status!) && Date.parse(before.starts_at) > Date.now();
    return { facts: before, body: (open ? replies.change : replies.over)(before, site) };
  }
  const done = await rpc<Result>(action === "confirm" ? "confirm_booking_by_token" : "cancel_booking_by_token", { p_token: token });
  const say = !done.ok ? replies.over : action === "confirm" ? replies.confirmed : replies.cancelled;
  return { facts: before, body: say(before, site) };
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
async function answer(code: string, site: string, key: string, from?: string): Promise<boolean> {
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

async function answered(clinic: string, key: string): Promise<boolean> {
  const { count, error } = await serviceClient().from("notifications").select("id", { count: "exact", head: true })
    .eq("clinic_id", clinic).eq("dedupe_key", key);
  if (error) throw new Error(`notifications: ${error.message}`);
  return Boolean(count);
}

/** Test mode: the secretary taps the button the patient would have tapped. */
export async function tapInTestMode(code: string, site: string): Promise<boolean> {
  return answer(code, site, `reply:test:${randomUUID()}`);
}

type Inbound = {
  metadata?: { phone_number_id?: string };
  messages?: {
    id: string; type: string; from?: string; from_user_id?: string;
    text?: { body?: string }; button?: { payload?: string; text?: string };
    interactive?: { button_reply?: { id?: string; title?: string } };
    image?: { caption?: string }; document?: { caption?: string }; video?: { caption?: string };
  }[];
  statuses?: { status: string; biz_opaque_callback_data?: string; errors?: { code?: number; title?: string; message?: string }[] }[];
};

const NOT_WRITTEN_BY_ANYONE = ["reaction", "system", "unsupported", "ephemeral"];

/** One delivery from Meta, as n8n passes it on: receipts, taps and messages. */
export async function receive(value: Inbound, site: string): Promise<void> {
  for (const s of value.statuses ?? []) {
    if (!s.biz_opaque_callback_data || !/^[0-9a-f-]{36}$/.test(s.biz_opaque_callback_data)) continue;
    const e = s.errors?.[0];
    await rpc("message_receipt", {
      p_id: s.biz_opaque_callback_data, p_status: s.status, p_error: e ? `${e.code ?? "-"}: ${e.message ?? e.title ?? ""}` : null,
    });
  }

  for (const m of value.messages ?? []) {
    const thread = m.from_user_id ?? m.from;
    if (!thread || NOT_WRITTEN_BY_ANYONE.includes(m.type)) continue;
    const phone = m.from ? `+${m.from.replace(/^\+/, "")}` : null;
    const code = m.button?.payload ?? m.interactive?.button_reply?.id;
    const ours = Boolean(code && /^(confirm|cancel|move|take|skip):/.test(code));
    const kept = await rpc<{ new: boolean; clinic: MessageClinic } | null>("receive_message", {
      p_phone_id: value.metadata?.phone_number_id ?? "", p_thread: thread, p_phone: phone, p_external_id: m.id, p_kind: m.type,
      p_body: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? m.image?.caption ?? m.document?.caption ?? m.video?.caption ?? null,
      p_needs_staff: !ours,
    });
    if (!kept) continue; // a number that isn't one of our clinics
    const key = `reply:${m.id}`;
    // Meta and n8n repeat a delivery they think was lost. Answered means it was acted on.
    if (!kept.new && (await answered(kept.clinic.id, key))) continue;
    if (ours && (await answer(code!, site, key, phone ?? thread))) continue;
    await queue([{
      clinic: kept.clinic, type: "reply", key: `nobody:${thread}:${dateOf(new Date(), kept.clinic.timezone)}`,
      to: phone ?? thread, name: null, body: replies.nobodyHere(kept.clinic, site), message: { buttons: [] },
    }]);
  }
}
